let masterVaultKey = null;
let currentUser = null;
let dbState = null;
let autoLockTimer = null;
let pendingBackupData = null;

const ROLE_PERMISSIONS = {
  administrador: { read: true, write: true, manageUsers: true, restore: true },
  responsavel:   { read: true, write: true, manageUsers: false, restore: false },
  visualizador:  { read: true, write: false, manageUsers: false, restore: false }
};

function can(perm) {
  return currentUser && ROLE_PERMISSIONS[currentUser.role] && ROLE_PERMISSIONS[currentUser.role][perm];
}

function resetAutoLock() {
  clearTimeout(autoLockTimer);
  if (masterVaultKey) {
    autoLockTimer = setTimeout(() => lockVaultNow('Bloqueado automaticamente por inatividade (5 min).'), 5 * 60 * 1000);
  }
}
['click', 'keydown', 'pointerdown'].forEach((ev) => document.addEventListener(ev, resetAutoLock));

function updateOnlineBadge() {
  const b = document.getElementById('netStatusBadge');
  b.textContent = navigator.onLine ? '● Offline-First Ativo (Online)' : '● Modo 100% Sem Internet';
}
window.addEventListener('online', updateOnlineBadge);
window.addEventListener('offline', updateOnlineBadge);

async function initAuthScreen() {
  updateOnlineBadge();
  const meta = await StorageAdapter.getMeta('vault_config');
  const subtitle = document.getElementById('lockSubtitle');
  const setupFields = document.getElementById('setupFields');
  const loginBox = document.getElementById('loginUserSelectBox');

  if (!meta) {
    subtitle.textContent = 'Primeiro acesso: crie a família e a senha mestra do Administrador.';
    setupFields.style.display = 'flex';
    loginBox.style.display = 'none';
  } else {
    subtitle.textContent = 'Cofre protegido com AES-256-GCM. Selecione o perfil e informe sua senha.';
    setupFields.style.display = 'none';
    loginBox.style.display = 'flex';
    const sel = document.getElementById('loginUserSelect');
    sel.innerHTML = '';
    meta.usersPublic.forEach((u) => {
      const opt = document.createElement('option');
      opt.value = u.id;
      opt.textContent = `${u.name} (${u.role.toUpperCase()})`;
      sel.appendChild(opt);
    });
  }
}

async function handleAuthSubmit() {
  const errEl = document.getElementById('authErrorMsg');
  errEl.textContent = '';
  const pass = document.getElementById('vaultPasswordInput').value;
  if (!pass || pass.length < 4) {
    errEl.textContent = 'Informe uma senha com pelo menos 4 caracteres.';
    return;
  }

  try {
    let meta = await StorageAdapter.getMeta('vault_config');

    if (!meta) {
      const famName = document.getElementById('setupFamilyName').value.trim() || 'Minha Família';
      const admName = document.getElementById('setupAdminName').value.trim() || 'Administrador';
      const salt = VaultCrypto.generateSaltB64();
      const key = await VaultCrypto.deriveMasterKey(pass, salt);
      const userSalt = VaultCrypto.generateSaltB64();
      const userVerifier = await VaultCrypto.hashVerifier(pass, userSalt);

      const adminUser = {
        id: 'u_' + Date.now(),
        name: admName,
        role: 'administrador',
        salt: userSalt,
        verifier: userVerifier,
        wrappedVaultPass: await VaultCrypto.encryptObject({ vaultPass: pass }, await VaultCrypto.deriveMasterKey(pass, userSalt)),
        createdAt: new Date().toLocaleString('pt-BR')
      };

      meta = {
        salt: salt,
        familyName: famName,
        usersPublic: [{ id: adminUser.id, name: adminUser.name, role: adminUser.role }],
        usersAuth: [adminUser]
      };

      const initialCategories = [
        { id: 'cat_sal', name: 'Salário / Renda', group: 'receita', budget: 0 },
        { id: 'cat_mor', name: 'Moradia e Contas Fixas', group: 'essencial', budget: 1500 },
        { id: 'cat_mer', name: 'Supermercado Básico', group: 'essencial', budget: 900 },
        { id: 'cat_del', name: 'Delivery e Restaurantes', group: 'estilo', budget: 400 },
        { id: 'cat_laz', name: 'Lazer e Assinaturas', group: 'estilo', budget: 300 },
        { id: 'cat_inv', name: 'Reserva / Investimentos', group: 'investimento', budget: 600 }
      ];

      await StorageAdapter.setMeta('vault_config', meta);
      masterVaultKey = key;
      currentUser = adminUser;

      dbState = {
        usuarios: meta.usersPublic,
        familias: [{ id: 'fam_1', name: famName }],
        contas: [{ id: 'acc_1', name: 'Conta Principal', balance: 0 }],
        receitas: [], despesas: [],
        categorias: initialCategories,
        cartoes: [], faturas: [], parcelamentos: [],
        metas: [], orcamentos: [], transferencias: [], recorrentes: [],
        historico: [{ at: new Date().toLocaleString('pt-BR'), user: admName, action: 'Criação do cofre financeiro criptografado.' }]
      };
      await StorageAdapter.saveFullDatabase(dbState, masterVaultKey);
    } else {
      const userId = document.getElementById('loginUserSelect').value;
      const userRecord = meta.usersAuth.find((u) => u.id === userId);
      if (!userRecord) throw new Error('Perfil não encontrado.');

      const checkHash = await VaultCrypto.hashVerifier(pass, userRecord.salt);
      if (checkHash !== userRecord.verifier) {
        errEl.textContent = 'Senha incorreta. Acesso negado ao cofre.';
        return;
      }

      const userKey = await VaultCrypto.deriveMasterKey(pass, userRecord.salt);
      const unwrapped = await VaultCrypto.decryptObject(userRecord.wrappedVaultPass, userKey);
      masterVaultKey = await VaultCrypto.deriveMasterKey(unwrapped.vaultPass, meta.salt);
      currentUser = userRecord;
      dbState = await StorageAdapter.loadFullDatabase(masterVaultKey);
      await logAudit('Acesso ao sistema desbloqueado.');
    }

    document.getElementById('vaultPasswordInput').value = '';
    document.getElementById('lockScreen').style.display = 'none';
    applyRoleRestrictions();
    renderAll();
    resetAutoLock();
  } catch (e) {
    errEl.textContent = 'Falha criptográfica ao abrir o cofre: ' + e.message;
  }
}

function lockVaultNow(msg) {
  masterVaultKey = null;
  currentUser = null;
  dbState = null;
  clearTimeout(autoLockTimer);
  document.getElementById('lockScreen').style.display = 'flex';
  initAuthScreen();
  if (msg) document.getElementById('authErrorMsg').textContent = msg;
}

function applyRoleRestrictions() {
  document.getElementById('activeUserBadge').textContent = `${currentUser.name} • ${currentUser.role.toUpperCase()}`;
  document.querySelectorAll('[data-write-only]').forEach((el) => {
    el.style.display = can('write') ? '' : 'none';
  });
  document.getElementById('adminUserCreateCard').style.display = can('manageUsers') ? '' : 'none';
  document.getElementById('restoreSection').style.display = can('restore') ? '' : 'none';
}

async function logAudit(actionText) {
  if (!dbState || !masterVaultKey) return;
  dbState.historico.unshift({
    at: new Date().toLocaleString('pt-BR'),
    user: currentUser.name,
    action: actionText
  });
  if (dbState.historico.length > 100) dbState.historico.pop();
  await StorageAdapter.saveEncryptedEntity('historico', dbState.historico, masterVaultKey);
}

function fmtBRL(val) {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function switchTab(panelId, btn) {
  document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  document.getElementById(panelId).classList.add('active');
  btn.classList.add('active');
}

// ==========================================
// OPERAÇÕES FINANCEIRAS E MOTOR DE ECONOMIA
// ==========================================
async function addAccount() {
  if (!can('write')) return;
  const name = document.getElementById('accName').value.trim();
  const bal = parseFloat(document.getElementById('accInitial').value) || 0;
  if (!name) return;
  dbState.contas.push({ id: 'acc_' + Date.now(), name, balance: bal });
  await StorageAdapter.saveEncryptedEntity('contas', dbState.contas, masterVaultKey);
  await logAudit(`Conta criada: ${name} (${fmtBRL(bal)})`);
  document.getElementById('accName').value = '';
  document.getElementById('accInitial').value = '';
  renderAll();
}

async function addTransaction() {
  if (!can('write')) return;
  const type = document.getElementById('movType').value;
  const desc = document.getElementById('movDesc').value.trim();
  const amount = parseFloat(document.getElementById('movAmount').value);
  const catId = document.getElementById('movCategory').value;
  const accId = document.getElementById('movAccount').value;
  const date = document.getElementById('movDate').value || new Date().toISOString().slice(0, 10);
  if (!desc || isNaN(amount) || amount <= 0) return;

  const acc = dbState.contas.find((a) => a.id === accId);
  if (!acc) return;

  const entry = { id: 'mov_' + Date.now(), type, desc, amount, catId, accId, date };
  if (type === 'receita') {
    dbState.receitas.push(entry);
    acc.balance += amount;
    await StorageAdapter.saveEncryptedEntity('receitas', dbState.receitas, masterVaultKey);
  } else {
    dbState.despesas.push(entry);
    acc.balance -= amount;
    await StorageAdapter.saveEncryptedEntity('despesas', dbState.despesas, masterVaultKey);
  }
  await StorageAdapter.saveEncryptedEntity('contas', dbState.contas, masterVaultKey);
  await logAudit(`Lançamento (${type}): ${desc} - ${fmtBRL(amount)}`);
  document.getElementById('movDesc').value = '';
  document.getElementById('movAmount').value = '';
  renderAll();
}

async function deleteMovement(id, type) {
  if (!can('write')) return;
  if (!confirm('Confirma a exclusão deste lançamento? O saldo da conta será estornado.')) return;
  const list = type === 'receita' ? dbState.receitas : dbState.despesas;
  const idx = list.findIndex((x) => x.id === id);
  if (idx === -1) return;
  const item = list[idx];
  const acc = dbState.contas.find((a) => a.id === item.accId);
  if (acc) acc.balance += (type === 'receita' ? -item.amount : item.amount);
  list.splice(idx, 1);
  await StorageAdapter.saveEncryptedEntity(type === 'receita' ? 'receitas' : 'despesas', list, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('contas', dbState.contas, masterVaultKey);
  await logAudit(`Exclusão protegida de ${type}: ${item.desc}`);
  renderAll();
}

async function makeTransfer() {
  if (!can('write')) return;
  const fromId = document.getElementById('trFrom').value;
  const toId = document.getElementById('trTo').value;
  const amount = parseFloat(document.getElementById('trAmount').value);
  if (fromId === toId || isNaN(amount) || amount <= 0) return;

  const fromAcc = dbState.contas.find((a) => a.id === fromId);
  const toAcc = dbState.contas.find((a) => a.id === toId);
  fromAcc.balance -= amount;
  toAcc.balance += amount;

  dbState.transferencias.push({ id: 'tr_' + Date.now(), fromId, toId, amount, date: new Date().toISOString().slice(0, 10) });
  await StorageAdapter.saveEncryptedEntity('transferencias', dbState.transferencias, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('contas', dbState.contas, masterVaultKey);
  await logAudit(`Transferência: ${fmtBRL(amount)} de ${fromAcc.name} para ${toAcc.name}`);
  document.getElementById('trAmount').value = '';
  renderAll();
}

async function addRecurring() {
  if (!can('write')) return;
  const type = document.getElementById('recType').value;
  const desc = document.getElementById('recDesc').value.trim();
  const amount = parseFloat(document.getElementById('recAmount').value);
  const catId = document.getElementById('recCat').value;
  const accId = document.getElementById('recAcc').value;
  if (!desc || isNaN(amount) || amount <= 0) return;

  dbState.recorrentes.push({ id: 'rec_' + Date.now(), type, desc, amount, catId, accId });
  await StorageAdapter.saveEncryptedEntity('recorrentes', dbState.recorrentes, masterVaultKey);
  await logAudit(`Recorrente cadastrada: ${desc} (${fmtBRL(amount)})`);
  document.getElementById('recDesc').value = '';
  document.getElementById('recAmount').value = '';
  alert('Conta recorrente salva! Use o botão "Lançar Recorrentes do Mês" no Painel.');
}

async function processRecurringNow() {
  if (!can('write')) return;
  if (dbState.recorrentes.length === 0) return alert('Nenhuma conta recorrente cadastrada.');
  const today = new Date().toISOString().slice(0, 10);
  for (const r of dbState.recorrentes) {
    const acc = dbState.contas.find((a) => a.id === r.accId);
    if (!acc) continue;
    const mov = { id: 'mov_' + Date.now() + Math.random(), type: r.type, desc: '[Recorrente] ' + r.desc, amount: r.amount, catId: r.catId, accId: r.accId, date: today };
    if (r.type === 'receita') { dbState.receitas.push(mov); acc.balance += r.amount; }
    else { dbState.despesas.push(mov); acc.balance -= r.amount; }
  }
  await StorageAdapter.saveEncryptedEntity('receitas', dbState.receitas, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('despesas', dbState.despesas, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('contas', dbState.contas, masterVaultKey);
  await logAudit('Processamento em lote de contas recorrentes.');
  renderAll();
}

// ==========================================
// CARTÕES, PARCELAMENTOS E FATURAS
// ==========================================
async function addCreditCard() {
  if (!can('write')) return;
  const name = document.getElementById('cardName').value.trim();
  const limit = parseFloat(document.getElementById('cardLimit').value) || 0;
  const dueDay = parseInt(document.getElementById('cardDueDay').value) || 10;
  if (!name) return;
  dbState.cartoes.push({ id: 'card_' + Date.now(), name, limit, dueDay });
  await StorageAdapter.saveEncryptedEntity('cartoes', dbState.cartoes, masterVaultKey);
  await logAudit(`Cartão cadastrado: ${name}`);
  document.getElementById('cardName').value = '';
  renderAll();
}

async function addInstallmentPurchase() {
  if (!can('write')) return;
  const cardId = document.getElementById('instCardSelect').value;
  const desc = document.getElementById('instDesc').value.trim();
  const total = parseFloat(document.getElementById('instTotal').value);
  const count = parseInt(document.getElementById('instCount').value) || 1;
  if (!cardId || !desc || isNaN(total) || total <= 0) return;

  const parcelValue = Number((total / count).toFixed(2));
  const purchId = 'parc_' + Date.now();
  dbState.parcelamentos.push({ id: purchId, cardId, desc, total, count });

  for (let p = 1; p <= count; p++) {
    dbState.faturas.push({
      id: `fat_${purchId}_${p}`,
      cardId,
      desc: `${desc} (${p}/${count})`,
      amount: parcelValue,
      paid: false
    });
  }
  await StorageAdapter.saveEncryptedEntity('parcelamentos', dbState.parcelamentos, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('faturas', dbState.faturas, masterVaultKey);
  await logAudit(`Parcelamento gerado: ${desc} em ${count}x de ${fmtBRL(parcelValue)}`);
  document.getElementById('instDesc').value = '';
  document.getElementById('instTotal').value = '';
  renderAll();
}

async function payInvoiceItem(fatId) {
  if (!can('write')) return;
  const fat = dbState.faturas.find((f) => f.id === fatId);
  if (!fat || fat.paid) return;
  const acc = dbState.contas[0];
  if (!acc) return alert('Crie uma conta bancária antes de pagar faturas.');
  fat.paid = true;
  acc.balance -= fat.amount;
  dbState.despesas.push({ id: 'mov_' + Date.now(), type: 'despesa', desc: 'Pgto Fatura: ' + fat.desc, amount: fat.amount, catId: 'cat_mor', accId: acc.id, date: new Date().toISOString().slice(0, 10) });
  await StorageAdapter.saveEncryptedEntity('faturas', dbState.faturas, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('contas', dbState.contas, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('despesas', dbState.despesas, masterVaultKey);
  await logAudit(`Fatura paga: ${fat.desc} (${fmtBRL(fat.amount)})`);
  renderAll();
}

// ==========================================
// METAS, ORÇAMENTOS E CATEGORIAS
// ==========================================
async function addGoal() {
  if (!can('write')) return;
  const name = document.getElementById('goalName').value.trim();
  const target = parseFloat(document.getElementById('goalTarget').value);
  const current = parseFloat(document.getElementById('goalCurrent').value) || 0;
  if (!name || isNaN(target) || target <= 0) return;
  dbState.metas.push({ id: 'goal_' + Date.now(), name, target, current });
  await StorageAdapter.saveEncryptedEntity('metas', dbState.metas, masterVaultKey);
  await logAudit(`Meta criada: ${name} (${fmtBRL(target)})`);
  document.getElementById('goalName').value = '';
  renderAll();
}

async function contributeGoal(goalId) {
  if (!can('write')) return;
  const g = dbState.metas.find((x) => x.id === goalId);
  if (!g) return;
  g.current += 100;
  await StorageAdapter.saveEncryptedEntity('metas', dbState.metas, masterVaultKey);
  await logAudit(`Aporte de R$ 100,00 na meta ${g.name}`);
  renderAll();
}

async function addCategory() {
  if (!can('write')) return;
  const name = document.getElementById('catName').value.trim();
  const group = document.getElementById('catGroup').value;
  const budget = parseFloat(document.getElementById('catBudget').value) || 0;
  if (!name) return;
  dbState.categorias.push({ id: 'cat_' + Date.now(), name, group, budget });
  await StorageAdapter.saveEncryptedEntity('categorias', dbState.categorias, masterVaultKey);
  dbState.orcamentos.push({ catName: name, limit: budget });
  await StorageAdapter.saveEncryptedEntity('orcamentos', dbState.orcamentos, masterVaultKey);
  await logAudit(`Categoria e orçamento criados: ${name}`);
  document.getElementById('catName').value = '';
  renderAll();
}

// ==========================================
// GESTÃO DE USUÁRIOS E PERMISSÕES
// ==========================================
async function createFamilyMember() {
  if (!can('manageUsers')) return;
  const name = document.getElementById('newUserName').value.trim();
  const role = document.getElementById('newUserRole').value;
  const pass = document.getElementById('newUserPass').value;
  if (!name || !pass || pass.length < 4) return alert('Preencha nome e senha (mín. 4 caracteres).');

  const meta = await StorageAdapter.getMeta('vault_config');
  const myPass = prompt('Por segurança, confirme a SUA senha de Administrador para autorizar o novo membro:');
  if (!myPass) return;

  const myKey = await VaultCrypto.deriveMasterKey(myPass, currentUser.salt);
  const unwrapped = await VaultCrypto.decryptObject(currentUser.wrappedVaultPass, myKey);

  const memberSalt = VaultCrypto.generateSaltB64();
  const memberVerifier = await VaultCrypto.hashVerifier(pass, memberSalt);
  const memberKey = await VaultCrypto.deriveMasterKey(pass, memberSalt);

  const newMember = {
    id: 'u_' + Date.now(),
    name,
    role,
    salt: memberSalt,
    verifier: memberVerifier,
    wrappedVaultPass: await VaultCrypto.encryptObject({ vaultPass: unwrapped.vaultPass }, memberKey),
    createdAt: new Date().toLocaleString('pt-BR')
  };

  meta.usersAuth.push(newMember);
  meta.usersPublic.push({ id: newMember.id, name: newMember.name, role: newMember.role, createdAt: newMember.createdAt });
  await StorageAdapter.setMeta('vault_config', meta);
  dbState.usuarios = meta.usersPublic;
  await StorageAdapter.saveEncryptedEntity('usuarios', dbState.usuarios, masterVaultKey);
  await logAudit(`Novo membro cadastrado: ${name} (${role})`);

  document.getElementById('newUserName').value = '';
  document.getElementById('newUserPass').value = '';
  renderAll();
}

// ==========================================
// BACKUP CRIPTOGRAFADO E RESTAURAÇÃO
// ==========================================
async function exportEncryptedBackup() {
  const bPass = document.getElementById('backupExportPass').value;
  if (!bPass || bPass.length < 4) return alert('Defina uma senha de pelo menos 4 caracteres para o arquivo de backup.');

  const salt = VaultCrypto.generateSaltB64();
  const bKey = await VaultCrypto.deriveMasterKey(bPass, salt);
  const payloadString = JSON.stringify(dbState);
  const checksum = await VaultCrypto.sha256Text(payloadString);
  const encrypted = await VaultCrypto.encryptObject({ checksum, dbState }, bKey);

  const backupPackage = {
    app: 'MeuControleFinanceiro',
    version: 1,
    exportedAt: new Date().toISOString(),
    salt,
    encrypted
  };

  const jsonText = JSON.stringify(backupPackage, null, 2);

  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: `backup-financeiro-${new Date().toISOString().slice(0, 10)}.json`,
        types: [{ description: 'Backup Criptografado JSON', accept: { 'application/json': ['.json'] } }]
      });
      const writable = await handle.createWritable();
      await writable.write(jsonText);
      await writable.close();
      await logAudit('Backup criptografado exportado em pasta escolhida.');
      alert('Backup salvo com sucesso!');
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }

  const blob = new Blob([jsonText], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `backup-financeiro-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  await logAudit('Backup criptografado exportado.');
}

async function previewBackupFile() {
  const file = document.getElementById('restoreFileInput').files[0];
  const pass = document.getElementById('restoreFilePass').value;
  if (!file || !pass) return alert('Selecione o arquivo .json e digite a senha do backup.');

  try {
    const raw = JSON.parse(await file.text());
    if (raw.app !== 'MeuControleFinanceiro' || !raw.salt || !raw.encrypted) {
      throw new Error('Formato de arquivo inválido.');
    }
    const bKey = await VaultCrypto.deriveMasterKey(pass, raw.salt);
    const decrypted = await VaultCrypto.decryptObject(raw.encrypted, bKey);
    const verifyHash = await VaultCrypto.sha256Text(JSON.stringify(decrypted.dbState));

    if (verifyHash !== decrypted.checksum) {
      throw new Error('Falha de integridade: arquivo corrompido ou adulterado.');
    }

    pendingBackupData = decrypted.dbState;
    const box = document.getElementById('restorePreviewBox');
    box.style.display = 'block';
    box.innerHTML = `<strong>✅ Integridade Verificada!</strong><br>
      Data do Backup: ${new Date(raw.exportedAt).toLocaleString('pt-BR')}<br>
      Contas: ${pendingBackupData.contas.length} | Receitas: ${pendingBackupData.receitas.length} | Despesas: ${pendingBackupData.despesas.length} | Metas: ${pendingBackupData.metas.length}`;
    document.getElementById('confirmRestoreBtn').style.display = 'inline-block';
  } catch (e) {
    alert('Não foi possível abrir o backup: senha incorreta ou arquivo inválido.');
  }
}

async function applyRestoredBackup() {
  if (!can('restore') || !pendingBackupData) return;
  dbState = pendingBackupData;
  await StorageAdapter.saveFullDatabase(dbState, masterVaultKey);
  await logAudit('Banco de dados restaurado a partir de backup criptografado.');
  pendingBackupData = null;
  document.getElementById('restorePreviewBox').style.display = 'none';
  document.getElementById('confirmRestoreBtn').style.display = 'none';
  renderAll();
  alert('Todos os registros foram restaurados com sucesso!');
}

// ==========================================
// RENDERIZAÇÃO E MOTOR DE SUGESTÃO DE CORTES
// ==========================================
function renderAll() {
  const totalBalance = dbState.contas.reduce((s, c) => s + c.balance, 0);
  const totalInc = dbState.receitas.reduce((s, r) => s + r.amount, 0);
  const totalExp = dbState.despesas.reduce((s, d) => s + d.amount, 0);
  const surplus = totalInc - totalExp;

  document.getElementById('kpiBalance').textContent = fmtBRL(totalBalance);
  document.getElementById('kpiIncome').textContent = fmtBRL(totalInc);
  document.getElementById('kpiExpense').textContent = fmtBRL(totalExp);
  const surEl = document.getElementById('kpiSurplus');
  surEl.textContent = fmtBRL(surplus);
  surEl.style.color = surplus >= 0 ? 'var(--green)' : 'var(--red)';

  // Diagnóstico 50-30-20 e Sugestões de Economia
  const ecoBox = document.getElementById('economySuggestions');
  if (totalInc > 0) {
    let estiloGasto = 0;
    let maiorVilao = { name: '', val: 0 };
    dbState.despesas.forEach((d) => {
      const cat = dbState.categorias.find((c) => c.id === d.catId);
      if (cat && cat.group === 'estilo') estiloGasto += d.amount;
      if (d.amount > maiorVilao.val) maiorVilao = { name: d.desc, val: d.amount };
    });
    const tetoEstilo = totalInc * 0.30;
    const excesso = estiloGasto - tetoEstilo;
    if (excesso > 0) {
      ecoBox.innerHTML = `⚠️ <strong>Oportunidade de Economia:</strong> Seus gastos com Estilo de Vida / Supérfluos estão em <b>${fmtBRL(estiloGasto)}</b> (acima do teto ideal de 30% = ${fmtBRL(tetoEstilo)}). Reduzindo <b>${fmtBRL(excesso)}</b> nessa área, você economiza <b>${fmtBRL(excesso * 12)}/ano</b>!`;
    } else if (surplus < totalInc * 0.20) {
      ecoBox.innerHTML = `💡 <strong>Dica de Ajuste:</strong> Sua maior despesa isolada foi <b>${maiorVilao.name}</b> (${fmtBRL(maiorVilao.val)}). Tente poupar ao menos 20% da sua renda (${fmtBRL(totalInc * 0.20)}/mês).`;
    } else {
      ecoBox.innerHTML = `✅ <strong>Excelente Equilíbrio!</strong> Você está poupando ${((surplus / totalInc) * 100).toFixed(1)}% da sua renda. Direcione essa sobra para suas Metas!`;
    }
  }

  // Contas
  const accT = document.getElementById('accountsTable');
  accT.innerHTML = dbState.contas.map((a) => `<tr><td>${a.name}</td><td>${fmtBRL(a.balance)}</td><td>🔒 Protegida</td></tr>`).join('');

  // Selects
  const catOpts = dbState.categorias.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  const accOpts = dbState.contas.map((a) => `<option value="${a.id}">${a.name}</option>`).join('');
  ['movCategory', 'recCat'].forEach((id) => (document.getElementById(id).innerHTML = catOpts));
  ['movAccount', 'trFrom', 'trTo', 'recAcc'].forEach((id) => (document.getElementById(id).innerHTML = accOpts));

  // Extrato
  const movT = document.getElementById('movTable');
  const allMovs = [
    ...dbState.receitas.map((r) => ({ ...r, tipo: 'receita' })),
    ...dbState.despesas.map((d) => ({ ...d, tipo: 'despesa' }))
  ].sort((a, b) => b.date.localeCompare(a.date));

  movT.innerHTML = allMovs.map((m) => {
    const cat = dbState.categorias.find((c) => c.id === m.catId);
    const acc = dbState.contas.find((a) => a.id === m.accId);
    const delBtn = can('write') ? `<button class="btn-red" onclick="deleteMovement('${m.id}','${m.tipo}')">Estornar</button>` : '—';
    return `<tr><td>${m.date}</td><td>${m.tipo.toUpperCase()}</td><td>${m.desc}</td><td>${cat ? cat.name : '-'}</td><td>${acc ? acc.name : '-'}</td><td style="color:${m.tipo === 'receita' ? 'var(--green)' : 'var(--red)'}">${fmtBRL(m.amount)}</td><td>${delBtn}</td></tr>`;
  }).join('');

  // Cartões e Faturas
  document.getElementById('instCardSelect').innerHTML = dbState.cartoes.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  document.getElementById('cardsTable').innerHTML = dbState.cartoes.map((c) => {
    const aberto = dbState.faturas.filter((f) => f.cardId === c.id && !f.paid).reduce((s, f) => s + f.amount, 0);
    return `<tr><td>${c.name}</td><td>${fmtBRL(c.limit)}</td><td>Dia ${c.dueDay}</td><td>${fmtBRL(aberto)}</td><td>Ativo</td></tr>`;
  }).join('');

  document.getElementById('invoicesTable').innerHTML = dbState.faturas.map((f) => {
    const card = dbState.cartoes.find((c) => c.id === f.cardId);
    const act = (!f.paid && can('write')) ? `<button class="btn-green" onclick="payInvoiceItem('${f.id}')">Pagar Parcela</button>` : (f.paid ? '✅ Paga' : 'Somente Leitura');
    return `<tr><td>${f.desc}</td><td>${card ? card.name : '-'}</td><td>Mensal</td><td>${fmtBRL(f.amount)}</td><td>${f.paid ? 'Quitada' : 'Aberta'}</td><td>${act}</td></tr>`;
  }).join('');

  // Metas e Categorias
  document.getElementById('goalsTable').innerHTML = dbState.metas.map((g) => {
    const pct = Math.min(100, Math.round((g.current / g.target) * 100));
    const btn = can('write') ? `<button class="btn-green" onclick="contributeGoal('${g.id}')">+ R$ 100</button>` : '—';
    return `<tr><td>${g.name}</td><td>${fmtBRL(g.current)}</td><td>${fmtBRL(g.target)}</td><td>${pct}%</td><td>${btn}</td></tr>`;
  }).join('');

  document.getElementBy
