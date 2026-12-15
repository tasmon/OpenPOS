// Storage adapter. Desktop: IndexedDB on this device. Web: the authenticated cloud records API.
// Backups are JSON with optional AES-GCM encryption.
const DB_NAME = 'openpos_v1';
const DB_VERSION = 1;
const BACKUP_STORES = ['products','customers','users','sales','settings'];
let db;

function openDB(){
  if(window.OpenPOSCloud?.enabled) return Promise.resolve(null);
  if(!window.indexedDB) return Promise.reject(new Error('Local database storage is unavailable in this app'));
  return new Promise((resolve,reject)=>{
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const d = e.target.result;
      if(!d.objectStoreNames.contains('products')) d.createObjectStore('products',{keyPath:'id',autoIncrement:true});
      if(!d.objectStoreNames.contains('customers')) d.createObjectStore('customers',{keyPath:'id',autoIncrement:true});
      if(!d.objectStoreNames.contains('users')) d.createObjectStore('users',{keyPath:'id',autoIncrement:true});
      if(!d.objectStoreNames.contains('sales')) d.createObjectStore('sales',{keyPath:'id',autoIncrement:true});
      if(!d.objectStoreNames.contains('settings')) d.createObjectStore('settings',{keyPath:'key'});
    };
    req.onsuccess = e => { db = e.target.result; resolve(db); };
    req.onerror = e => reject(e.target.error);
  });
}

async function tx(storeName, mode='readonly'){ if(!db) await openDB(); return db.transaction(storeName, mode).objectStore(storeName); }
function request(store, operation){ return new Promise((res,rej)=>{ const r = operation(store); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }

function usesCloud(){ return window.OpenPOSCloud?.enabled === true; }
async function saveCloudRecord(storeName,value,method,{storeId} = {}){
  if(storeName === 'users') throw new Error('Web team members are managed from the Team page');
  OpenPOSCloud.requireContext();
  const record = {...value};
  const recordId = record.id ?? record.key;
  const result = await OpenPOSCloud.recordsRequest(storeName, {
    method,
    id: method === 'PUT' ? recordId : undefined,
    record,
    storeId
  });
  return result.id ?? recordId;
}

async function add(storeName, value, options = {}){
  if(usesCloud()) return saveCloudRecord(storeName,value,'POST',options);
  return request(await tx(storeName,'readwrite'), s=>s.add(value));
}
// Saves a sale and gives it the next invoice number.
// Web: the server assigns it from the active store's counter, so all tills in a store share one sequence.
// Desktop: the sale's auto-increment ID is the invoice number, written in the same transaction.
async function addSale(sale, { invoicePrefix = '' } = {}){
  if(usesCloud()){
    OpenPOSCloud.requireContext();
    const result = await OpenPOSCloud.recordsRequest('sales', { method: 'POST', record: { ...sale, invoicePrefix } });
    return { ...sale, id: result.id ?? sale.id, invoiceNumber: result.invoiceNumber, invoicePrefix: result.invoicePrefix ?? invoicePrefix };
  }
  if(!db) await openDB();
  return new Promise((resolve,reject)=>{
    const transaction = db.transaction('sales','readwrite');
    const store = transaction.objectStore('sales');
    let saved;
    const addRequest = store.add({ ...sale, invoicePrefix });
    addRequest.onsuccess = () => {
      saved = { ...sale, id: addRequest.result, invoiceNumber: addRequest.result, invoicePrefix };
      store.put(saved);
    };
    transaction.oncomplete = () => resolve(saved);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('The sale could not be saved'));
  });
}
async function put(storeName, value, options = {}){
  if(usesCloud()) return saveCloudRecord(storeName,value,'PUT',options);
  return request(await tx(storeName,'readwrite'), s=>s.put(value));
}
async function getAll(storeName, options = {}){
  if(usesCloud()){
    if(storeName === 'users') return [];
    OpenPOSCloud.requireContext();
    return (await OpenPOSCloud.recordsRequest(storeName,options)).records;
  }
  return request(await tx(storeName), s=>s.getAll());
}
async function getById(storeName, id, options = {}){
  if(usesCloud()){
    if(storeName === 'users') return null;
    OpenPOSCloud.requireContext();
    return (await OpenPOSCloud.recordsRequest(storeName,{...options,id})).data;
  }
  return request(await tx(storeName), s=>s.get(id));
}
async function clearStore(storeName){
  if(usesCloud()){
    if(storeName === 'users') throw new Error('Web team members are managed from the Team page');
    OpenPOSCloud.requireContext();
    await OpenPOSCloud.recordsRequest(storeName,{method:'DELETE'});
    return;
  }
  await request(await tx(storeName,'readwrite'), s=>s.clear());
}
async function del(storeName, id, options = {}){
  if(usesCloud()){
    if(storeName === 'users') throw new Error('Web team members are managed from the Team page');
    OpenPOSCloud.requireContext();
    await OpenPOSCloud.recordsRequest(storeName,{...options,method:'DELETE',id});
    return;
  }
  await request(await tx(storeName,'readwrite'), s=>s.delete(id));
}

// Settings helpers (settings store uses keyPath 'key')
async function getSetting(key){
  if(usesCloud()) return (await getById('settings',key))?.value ?? null;
  const record = await request(await tx('settings'), s=>s.get(key));
  return record ? record.value : null;
}
async function getSettings(keys){
  if(usesCloud()){
    OpenPOSCloud.requireContext();
    return (await OpenPOSCloud.recordsRequest('settings',{ids:keys})).records;
  }
  const settings=await getAll('settings');
  const values=new Map(settings.map(setting=>[setting.key,setting.value]));
  return keys.filter(key=>values.has(key)).map(key=>({key,value:values.get(key)}));
}
async function setSetting(key,value){
  if(usesCloud()) return saveCloudRecord('settings',{key,value},'PUT');
  return request(await tx('settings','readwrite'), s=>s.put({key,value}));
}

// Export full DB as JSON
async function exportDB(){
  const out = {};
  for(const s of BACKUP_STORES) out[s]=await getAll(s);
  return JSON.stringify({meta:{app:'OpenPOS',exportedAt:new Date().toISOString()},data:out});
}

// Import JSON. The whole file is validated before anything is cleared.
async function importDB(json){
  let obj;
  try{ obj = typeof json==='string' ? JSON.parse(json) : json; }
  catch{ throw new Error('This file is not a valid OpenPOS backup'); }
  const data = obj && typeof obj === 'object' ? obj.data : null;
  if(!data || typeof data !== 'object' || !BACKUP_STORES.some(store => store in data)){
    throw new Error('This file is not a valid OpenPOS backup');
  }
  for(const store of BACKUP_STORES){
    if(store in data && !Array.isArray(data[store])) throw new Error(`Backup section "${store}" is damaged`);
  }
  if(!usesCloud() && Array.isArray(data.users) && data.users.length === 0){
    throw new Error('This backup has no user accounts; importing it would lock you out of the desktop app');
  }
  for(const store of BACKUP_STORES){
    if(!(store in data)) continue;
    if(usesCloud() && store === 'users') continue;
    await clearStore(store);
    for(const item of data[store]){
      if(!item || typeof item !== 'object') continue;
      await add(store,item).catch(()=>put(store,item));
    }
  }
}

// Crypto helpers: derive key from password -> AES-GCM (format kept compatible with older backups)
async function deriveKey(password, salt){ const enc = new TextEncoder(); const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), {name:'PBKDF2'}, false, ['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'}, keyMaterial, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
}
function bytesToBase64(bytes){
  // Chunked: spreading a large array into fromCharCode overflows the call stack on big backups.
  let binary='';
  for(let index=0; index<bytes.length; index+=0x8000){
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index+0x8000));
  }
  return btoa(binary);
}
function base64ToBytes(text){
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for(let index=0; index<binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
async function encryptPayload(plainText, password){
  const salt = crypto.getRandomValues(new Uint8Array(12));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, Array.from(salt).join(','));
  const ct = await crypto.subtle.encrypt({name:'AES-GCM',iv}, key, new TextEncoder().encode(plainText));
  return bytesToBase64(salt) + '.' + bytesToBase64(iv) + '.' + bytesToBase64(new Uint8Array(ct));
}
async function decryptPayload(payloadB64, password){
  const parts = String(payloadB64).trim().split('.');
  if(parts.length !== 3) throw new Error('This file is not an encrypted OpenPOS backup');
  let salt, iv, ct;
  try{ [salt, iv, ct] = parts.map(base64ToBytes); }
  catch{ throw new Error('This file is not an encrypted OpenPOS backup'); }
  const key = await deriveKey(password, Array.from(salt).join(','));
  try{ return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv}, key, ct)); }
  catch{ throw new Error('The backup password is incorrect or the file is damaged'); }
}
function isEncryptedBackup(text){ return /^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/.test(String(text).trim()); }

function download(filename, content){ const a = document.createElement('a'); const blob = new Blob([content],{type:'application/json'}); a.href=URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),5000); }

async function exportBackup({encrypt=false,password} = {}){
  const json = await exportDB();
  const stamp = new Date().toISOString().slice(0,10);
  if(encrypt && password) download(`openpos-backup-${stamp}-encrypted.json`, await encryptPayload(json,password));
  else download(`openpos-backup-${stamp}.json`,json);
}

// Encrypted backups are detected automatically; getPassword is only called for them.
async function importBackupFile(file, {password, getPassword} = {}){
  const txt = await file.text();
  if(isEncryptedBackup(txt)){
    const secret = password ?? (getPassword ? await getPassword() : null);
    if(!secret) throw new Error('A password is required for this encrypted backup');
    return importDB(await decryptPayload(txt,secret));
  }
  return importDB(txt);
}

window.OpenPOSDB = {openDB,add,addSale,put,getAll,getById,del,clearStore,getSetting,getSettings,setSetting,exportDB,importDB,exportBackup,importBackupFile,encryptPayload,decryptPayload};
