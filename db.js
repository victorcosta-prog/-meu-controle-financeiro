const StorageAdapter = (() => {
  const DB_NAME = 'MeuControleFinanceiroDB';
  const DB_VERSION = 1;
  const META_STORE = 'vault_meta';
  const DATA_STORE = 'vault_records';

  const ENTITIES = [
    'usuarios', 'familias', 'contas', 'receitas', 'despesas',
    'categorias', 'cartoes', 'faturas', 'parcelamentos',
    'metas', 'orcamentos', 'transferencias', 'recorrentes', 'historico'
  ];

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(DATA_STORE)) {
          db.createObjectStore(DATA_STORE, { keyPath: 'entity' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function getMeta(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  }

  async function setMeta(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      tx.objectStore(META_STORE).put({ key, value });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function saveEncryptedEntity(entity, list, masterKey) {
    if (!masterKey) throw new Error('Cofre bloqueado: chave criptográfica ausente.');
    const envelope = await VaultCrypto.encryptObject(list, masterKey);
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DATA_STORE, 'readwrite');
      tx.objectStore(DATA_STORE).put({ entity, envelope, updatedAt: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function loadEncryptedEntity(entity, masterKey) {
    if (!masterKey) throw new Error('Cofre bloqueado: chave criptográfica ausente.');
    const db = await openDB();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(DATA_STORE, 'readonly');
      const req = tx.objectStore(DATA_STORE).get(entity);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (!record) return [];
    return VaultCrypto.decryptObject(record.envelope, masterKey);
  }

  async function loadFullDatabase(masterKey) {
    const snapshot = {};
    for (const ent of ENTITIES) {
      snapshot[ent] = await loadEncryptedEntity(ent, masterKey);
    }
    return snapshot;
  }

  async function saveFullDatabase(snapshot, masterKey) {
    for (const ent of ENTITIES) {
      await saveEncryptedEntity(ent, snapshot[ent] || [], masterKey);
    }
  }

  return {
    ENTITIES,
    getMeta,
    setMeta,
    saveEncryptedEntity,
    loadEncryptedEntity,
    loadFullDatabase,
    saveFullDatabase
  };
})();
