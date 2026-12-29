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
    dbState.faturas.push({ id: `fat_${purchId}_${p}`, cardId, desc: `${desc} (${p}/${count})`, amount: parcelValue, paid: false });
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
  const movItem = { id: 'mov_' + Date.now(), type: 'despesa', desc: 'Pgto Fatura: ' + fat.desc, amount: fat.amount, catId: 'cat_mor', accId: acc.id, date: new Date().toISOString().slice(0, 10) };
  dbState.despesas.push(movItem);
  await StorageAdapter.saveEncryptedEntity('faturas', dbState.faturas, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('contas', dbState.contas, masterVaultKey);
  await StorageAdapter.saveEncryptedEntity('despesas', dbState.despesas, masterVaultKey);
  await logAudit(`Fatura paga: ${fat.desc} (${fmtBRL(fat.amount)})`);
  renderAll();
}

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

async function createFamilyMember() {
  if (!can('manageUsers')) return;
  const name = document.getElementById('newUserName').value.trim();
  const role = document.getElementById('newUserRole').value;
  const pass = document.getElementById('newUserPass').value;
  if (!name || !pass || pass.length < 4) return alert('Preencha nome e senha (mín. 4 caracteres).');

  const meta = await StorageAdapter.getMeta('vault_config');
  const myPass = prompt('Confirme a SUA senha de Administrador para autorizar o novo membro:');
  if (!myPass) return;

  const myKey = await VaultCrypto.deriveMasterKey(myPass, currentUser.salt);
  const unwrapped = await VaultCrypto.decryptObject(currentUser.wrappedVaultPass, myKey);

  const memberSalt = VaultCrypto.generateSaltB64();
  const memberVerifier = await VaultCrypto.hashVerifier(pass, memberSalt);
  const memberKey = await VaultCrypto.deriveMasterKey(pass, memberSalt);
  const wrappedMember = await VaultCrypto.encryptObject({ vaultPass: unwrapped.vaultPass }, memberKey);

  const newMember = {
    id: 'u_' + Date.now(),
    name, role,
    salt: memberSalt,
    verifier: memberVerifier,
    wrappedVaultPass: wrappedMember,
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

async function exportEncryptedBackup() {
  const bPass = document.getElementById('backupExportPass').value;
  if (!bPass || bPass.length < 4) return alert('Defina uma senha de pelo menos 4 caracteres para o backup.');

  const salt = VaultCrypto.generateSaltB64();
  const bKey = await VaultCrypto.deriveMasterKey(bPass, salt);
  const checksum = await VaultCrypto.sha256Text(JSON.stringify(dbState));
  const encrypted = await VaultCrypto.encryptObject({ checksum, dbState }, bKey);

  const backupPackage = { app: 'MeuControleFinanceiro', version: 1, exportedAt: new Date().toISOString(), salt, encrypted };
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
    if (raw.app !== 'MeuControleFinanceiro' || !raw.salt || !raw.encrypted) throw new Error('Formato inválido.');
    const bKey = await VaultCrypto.deriveMasterKey(pass, raw.salt);
    const decrypted = await VaultCrypto.decryptObject(raw.encrypted, bKey);
    const verifyHash = await VaultCrypto.sha256Text(JSON.stringify(decrypted.dbState));
    if (verifyHash !== decrypted.checksum) throw new Error('Arquivo adulterado.');

    pendingBackupData = decrypted.dbState;
    const box = document.getElementById('restorePreviewBox');
    box.style.display = 'block';
    box.innerHTML = `<strong>✅ Integridade Verificada!</strong><br>Data: ${new Date(raw.exportedAt).toLocaleString('pt-BR')}<br>Contas: ${pendingBackupData.contas.length} | Receitas: ${pendingBackupData.receitas.length} | Despesas: ${pendingBackupData.despesas.length} | Metas: ${pendingBackupData.metas.length}`;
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
      ecoBox.innerHTML = `⚠️ <strong>Oportunidade de Economia:</strong> Gastos com Estilo de Vida em <b>${fmtBRL(estiloGasto)}</b> (acima do teto de 30% = ${fmtBRL(tetoEstilo)}). Reduzindo <b>${fmtBRL(excesso)}</b>, você economiza <b>${fmtBRL(excesso * 12)}/ano</b>!`;
    } else if (surplus < totalInc * 0.20) {
      ecoBox.innerHTML = `💡 <strong>Dica de Ajuste:</strong> Maior despesa isolada: <b>${maiorVilao.name}</b> (${fmtBRL(maiorVilao.val)}). Tente poupar 20% da renda (${fmtBRL(totalInc * 0.20)}/mês).`;
    } else {
      ecoBox.innerHTML = `✅ <strong>Excelente Equilíbrio!</strong> Você está poupando ${((surplus / totalInc) * 100).toFixed(1)}% da renda. Direcione para suas Metas!`;
    }
  }

  document.getElementById('accountsTable').innerHTML = dbState.contas.map((a) => `<tr><td>${a.name}</td><td>${fmtBRL(a.balance)}</td><td>🔒 Protegida</td></tr>`).join('');

  const catOpts = dbState.categorias.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  const accOpts = dbState.contas.map((a) => `<option value="${a.id}">${a.name}</option>`).join('');
  ['movCategory', 'recCat'].forEach((id) => (document.getElementById(id).innerHTML = catOpts));
  ['movAccount', 'trFrom', 'trTo', 'recAcc'].forEach((id) => (document.getElementById(id).innerHTML = accOpts));

  const allMovs = [
    ...dbState.receitas.map((r) => ({ ...r, tipo: 'receita' })),
    ...dbState.despesas.map((d) => ({ ...d, tipo: 'despesa' }))
  ].sort((a, b) => b.date.localeCompare(a.date));

  document.getElementById('movTable').innerHTML = allMovs.map((m) => {
    const cat = dbState.categorias.find((c) => c.id === m.catId);
    const acc = dbState.contas.find((a) => a.id === m.accId);
    const delBtn = can('write') ? `<button class="btn-red" onclick="deleteMovement('${m.id}','${m.tipo}')">Estornar</button>` : '—';
    return `<tr><td>${m.date}</td><td>${m.tipo.toUpperCase()}</td><td>${m.desc}</td><td>${cat ? cat.name : '-'}</td><td>${acc ? acc.name : '-'}</td><td style="color:${m.tipo === 'receita' ? 'var(--green)' : 'var(--red)'}">${fmtBRL(m.amount)}</td><td>${delBtn}</td></tr>`;
  }).join('');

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

  document.getElementById('goalsTable').innerHTML = dbState.metas.map((g) => {
    const pct = Math.min(100, Math.round((g.current / g.target) * 100));
    const btn = can('write') ? `<button class="btn-green" onclick="contributeGoal('${g.id}')">+ R$ 100</button>` : '—';
    return `<tr><td>${g.name}</td><td>${fmtBRL(g.current)}</td><td>${fmtBRL(g.target)}</td><td>${pct}%</td><td>${btn}</td></tr>`;
  }).join('');

  document.getElementById('categoriesTable').innerHTML = dbState.categorias.map((c) => {
    const spent = dbState.despesas.filter((d) => d.catId === c.id).reduce((s, d) => s + d.amount, 0);
    return `<tr><td>${c.name}</td><td>${c.group.toUpperCase()}</td><td>${fmtBRL(c.budget)}</td><td style="color:${c.budget > 0 && spent > c.budget ? 'var(--red)' : 'inherit'}">${fmtBRL(spent)}</td></tr>`;
  }).join('');

  document.getElementById('usersTable').innerHTML = dbState.usuarios.map((u) => `<tr><td>${u.name}</td><td>${u.role.toUpperCase()}</td><td>${u.createdAt || 'Inicial'}</td></tr>`).join('');
  document.getElementById('auditTable').innerHTML = dbState.historico.map((h) => `<tr><td>${h.at}</td><td>${h.user}</td><td>${h.action}</td></tr>`).join('');
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./service-worker.js').catch(() => {}));
}

initAuthScreen();
