// Authentication adapter.
// Desktop: local accounts in the device database (salted PBKDF2; older SHA-256 hashes
// are verified once and upgraded on the next successful sign-in).
// Web: email accounts handled by the server API (see cloud.js).
(function(){
const ROLES = ['admin','manager','cashier'];
const PBKDF2_ITERATIONS = 210000;
const SESSION_KEY = 'openpos_user';
const MIN_LOCAL_PASSWORD = 8;

function cloudEnabled(){ return window.OpenPOSCloud?.enabled === true; }
function toHex(buffer){ return Array.from(new Uint8Array(buffer)).map(b=>b.toString(16).padStart(2,'0')).join(''); }
function fromHex(hex){ const bytes = new Uint8Array(hex.length/2); for(let i=0;i<bytes.length;i++) bytes[i]=parseInt(hex.substr(i*2,2),16); return bytes; }

async function legacyHash(value){
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}
async function pbkdf2(value, salt, iterations){
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(value), {name:'PBKDF2'}, false, ['deriveBits']);
  return toHex(await crypto.subtle.deriveBits({name:'PBKDF2', salt, iterations, hash:'SHA-256'}, key, 256));
}
async function hashSecret(value){
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${await pbkdf2(value, salt, PBKDF2_ITERATIONS)}`;
}
function constantTimeEqual(left, right){
  if(typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let diff = 0;
  for(let i=0;i<left.length;i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}
async function verifySecret(value, stored){
  if(typeof stored !== 'string' || !stored) return false;
  if(stored.startsWith('pbkdf2$')){
    const [, iterations, saltHex, hash] = stored.split('$');
    return constantTimeEqual(await pbkdf2(value, fromHex(saltHex), Number(iterations)), hash);
  }
  return constantTimeEqual(await legacyHash(value), stored);
}
function isLegacy(stored){ return typeof stored === 'string' && !stored.startsWith('pbkdf2$'); }
function normalizeAnswer(answer){ return String(answer ?? '').trim().toLowerCase(); }
function sameName(left, right){ return String(left||'').trim().toLowerCase() === String(right||'').trim().toLowerCase(); }

function validateRole(role){ if(!ROLES.includes(role)) throw new Error('Choose a valid role: admin, manager, or cashier'); }
function validatePassword(password){
  if(typeof password !== 'string' || password.length < MIN_LOCAL_PASSWORD) throw new Error(`Use a password with at least ${MIN_LOCAL_PASSWORD} characters`);
  if(password.length > 256) throw new Error('That password is too long');
}

async function localUsers(){ return OpenPOSDB.getAll('users'); }
async function hasLocalUsers(){ return (await localUsers()).length > 0; }
async function findLocalUser(identifier){
  const users = await localUsers();
  return users.find(u=>u.id===identifier) || users.find(u=>sameName(u.username, identifier)) || null;
}

async function createUser(username,password,role='cashier',securityQA=[]){
  if(cloudEnabled()) throw new Error('Use email sign-up to create a web account');
  const name = String(username||'').trim();
  if(!name || name.length > 60) throw new Error('Enter a username up to 60 characters');
  validatePassword(password);
  validateRole(role);
  if(await findLocalUser(name)) throw new Error('That username is already in use');
  const u = {username:name,passwordHash:await hashSecret(password),role,securityQA,createdAt:new Date().toISOString()};
  return OpenPOSDB.add('users',u);
}

async function listUsers(){ return cloudEnabled() ? OpenPOSCloud.listMembers() : localUsers(); }
async function getUserByUsername(username){
  if(!cloudEnabled()) return findLocalUser(username);
  const users = await listUsers();
  return users.find(u=>u.username===username || u.email===username || u.user_id===username);
}

function setSession(u){ sessionStorage.setItem(SESSION_KEY,JSON.stringify({id:u.id,username:u.username,role:u.role})); }

async function login(username,password){
  if(cloudEnabled()){
    const user = await OpenPOSCloud.signIn(username,password);
    return {id:user.id,username:user.email,email:user.email,role:OpenPOSCloud.membership?.role || null};
  }
  const u = await findLocalUser(username);
  const ok = u ? await verifySecret(String(password||''), u.passwordHash) : false;
  if(!ok) throw new Error('Username or password is incorrect');
  if(isLegacy(u.passwordHash)){
    u.passwordHash = await hashSecret(password);
    await OpenPOSDB.put('users',u).catch(error=>console.warn('Password hash upgrade failed',error));
  }
  setSession(u);
  return u;
}

async function signUp(email,password){ return OpenPOSCloud.signUp(email,password); }
async function logout(){ if(cloudEnabled()) return OpenPOSCloud.signOut(); sessionStorage.removeItem(SESSION_KEY); }

function currentUser(){
  if(cloudEnabled()){
    const user = OpenPOSCloud.currentUser();
    if(!user) return null;
    const role = OpenPOSCloud.membership?.role;
    return {id:user.id,username:user.email,email:user.email,businessRole:role||null,role:role === 'owner' || role === 'admin' ? 'admin' : role || null};
  }
  try{ const s = sessionStorage.getItem(SESSION_KEY); return s ? JSON.parse(s) : null; }
  catch{ return null; }
}

// Desktop: re-check the saved session against the database (the account may have
// been removed or its role changed since).
async function restoreSession(){
  if(cloudEnabled()) return currentUser();
  const saved = currentUser();
  if(!saved) return null;
  const u = await findLocalUser(saved.id);
  if(!u){ sessionStorage.removeItem(SESSION_KEY); return null; }
  setSession(u);
  return currentUser();
}

async function resetCloudPassword(email,recoveryCode,newPassword){
  if(!cloudEnabled()) throw new Error('Cloud password recovery is only available in the web app');
  return OpenPOSCloud.resetPassword(email,recoveryCode,newPassword);
}

async function hashSecurityAnswers(qa){
  const out = [];
  for(const item of qa){
    const answer = normalizeAnswer(item.answer);
    if(!answer) continue;
    out.push({q:item.q,answerHash:await hashSecret(answer)});
  }
  return out;
}

// Requires at least two correct answers (or all of them if fewer than two are stored).
async function verifySecurityAnswers(username, answers){
  if(cloudEnabled()) throw new Error('Security questions are not used for web accounts');
  const u = await findLocalUser(username);
  if(!u || !u.securityQA || u.securityQA.length===0) return false;
  let correct = 0;
  for(const qa of u.securityQA){
    const value = normalizeAnswer(answers[qa.q]);
    if(value && await verifySecret(value, qa.answerHash)) correct++;
  }
  return correct >= Math.min(2, u.securityQA.length);
}

async function resetPassword(username,answers,newPassword){
  if(cloudEnabled()) throw new Error('Use a recovery code to reset a web account');
  validatePassword(newPassword);
  if(!await verifySecurityAnswers(username,answers)) throw new Error('Security answers did not match');
  const u = await findLocalUser(username);
  u.passwordHash = await hashSecret(newPassword);
  return OpenPOSDB.put('users',u);
}

async function changePassword(currentPassword,newPassword){
  if(cloudEnabled()) throw new Error('Use a recovery code to change a web account password');
  const session = currentUser();
  const u = session ? await findLocalUser(session.id) : null;
  if(!u || !await verifySecret(String(currentPassword||''), u.passwordHash)) throw new Error('Your current password is incorrect');
  validatePassword(newPassword);
  u.passwordHash = await hashSecret(newPassword);
  return OpenPOSDB.put('users',u);
}

async function adminCount(){ return (await localUsers()).filter(x=>x.role==='admin').length; }

async function updateUser(identifier, changes={}){
  if(cloudEnabled()){
    if(changes.role) return OpenPOSCloud.updateMemberRole(identifier, changes.role);
    throw new Error('Web accounts are managed through email authentication');
  }
  const u = await findLocalUser(identifier);
  if(!u) throw new Error('User not found');
  if(changes.username !== undefined){
    const name = String(changes.username).trim();
    if(!name || name.length > 60) throw new Error('Enter a username up to 60 characters');
    const other = await findLocalUser(name);
    if(other && other.id !== u.id) throw new Error('That username is already in use');
    u.username = name;
  }
  if(changes.role !== undefined && changes.role !== u.role){
    validateRole(changes.role);
    if(u.role === 'admin' && await adminCount() <= 1) throw new Error('Keep at least one admin account');
    u.role = changes.role;
  }
  if(changes.password !== undefined){
    validatePassword(changes.password);
    u.passwordHash = await hashSecret(changes.password);
  }
  await OpenPOSDB.put('users', u);
  const session = currentUser();
  if(session && session.id === u.id) setSession(u);
  return u.id;
}

async function deleteUser(identifier){
  if(cloudEnabled()){
    const u=await getUserByUsername(identifier);
    if(!u) throw new Error('Team member not found');
    if(u.user_id===currentUser()?.id) throw new Error('Cannot remove your own account');
    return OpenPOSCloud.removeMember(u.user_id);
  }
  const u = await findLocalUser(identifier);
  if(!u) throw new Error('User not found');
  if(currentUser()?.id === u.id) throw new Error('You cannot delete the account you are signed in with');
  if(u.role==='admin' && await adminCount()<=1) throw new Error('Keep at least one admin account');
  return OpenPOSDB.del('users', u.id);
}

window.OpenPOSAuth = {ROLES,MIN_LOCAL_PASSWORD,createUser,hasLocalUsers,listUsers,getUserByUsername,login,signUp,logout,currentUser,restoreSession,verifySecurityAnswers,resetPassword,changePassword,resetCloudPassword,hashSecurityAnswers,updateUser,deleteUser};
})();
