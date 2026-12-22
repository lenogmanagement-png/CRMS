(function(){
'use strict';
const root=document.getElementById('admin-access-app'),user=window.__LENOG_USER__;
if(!root||!user)return;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone=v=>JSON.parse(JSON.stringify(v));
const canManage=()=>!!window.lenogCanEdit?.('admin');
const initials=name=>name.split(/\s+/).filter(Boolean).slice(0,2).map(s=>s[0]).join('').toUpperCase();
const groupIcons={'Shared Resources & Pipeline':'briefcase','Database Management':'database','Analytics':'chart-bar','Reports':'report','Administration':'shield-lock'};
let users=[],modules=[],selected=null,draft=null,baseline='',busy=false,loaded=false,loadVersion=0;
const expanded=new Set(['Shared Resources & Pipeline']);
const $=id=>document.getElementById('uam-'+id);
const dirty=()=>!!draft&&JSON.stringify(draft)!==baseline;
function message(text,error=false){$('status').textContent=text;$('status').className='uam-status'+(error?' error':'');}
async function api(path,method='GET',body){
 const response=await fetch(path,{method,headers:{'Content-Type':'application/json','X-User-Email':user.email},body:body?JSON.stringify(body):undefined});
 if(response.status===204)return;
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'Unable to save changes.');
 return data;
}
function discard(){return !dirty()||confirm('Discard unsaved access changes? Your changes have not been saved.');}
function choose(email){if(busy||email===selected)return;if(!discard())return;select(email);message('');}
function select(email){const u=users.find(u=>u.email===email);selected=u?.email||null;draft=u?{name:u.name,active:u.active,perms:clone(u.perms)}:null;baseline=JSON.stringify(draft);renderList();renderEditor();}
function mount(){
 root.innerHTML=`<div class="uam-header"><div><div class="uam-eyebrow">Administration</div><h2>User &amp; Access Management</h2><p>Manage your team and give each person the access they need.</p></div><button class="btn btn-add" id="uam-add" disabled><i class="ti ti-user-plus" aria-hidden="true"></i> Add User</button></div>
 <div class="uam-kpis" id="uam-kpis"></div><div id="uam-status" class="uam-status" role="status" aria-live="polite"></div>
 <div class="uam-layout"><aside class="uam-directory" aria-label="User selection"><div class="uam-directory-head"><h3>Your team</h3><div class="uam-search"><i class="ti ti-search" aria-hidden="true"></i><input class="adm-inp" id="uam-search" type="search" placeholder="Search name or email" aria-label="Search users"></div><select class="adm-inp uam-filter" id="uam-filter" aria-label="Filter user status"><option value="all">All users</option><option value="active">Active users</option><option value="inactive">Inactive users</option></select></div><div class="uam-user-list" id="uam-users"></div><div class="uam-directory-foot" id="uam-list-count"></div></aside><section class="uam-editor" id="uam-editor" aria-label="Selected user access"></section></div>
 <dialog class="uam-dialog" id="uam-add-dialog" aria-labelledby="uam-add-title"><h3 id="uam-add-title">Add a user</h3><p class="uam-muted">Create their account, then choose their module permissions.</p><form id="uam-add-form"><label class="uam-field">Full name<input class="adm-inp" id="uam-new-name" required maxlength="200" autocomplete="name"></label><label class="uam-field">Work email<input class="adm-inp" id="uam-new-email" type="email" required autocomplete="email"></label><p class="uam-muted" id="uam-add-error" role="alert"></p><div class="uam-dialog-actions"><button class="btn" type="button" id="uam-add-cancel">Cancel</button><button class="btn btn-add" id="uam-create" type="submit">Add User</button></div></form></dialog>`;
 $('search').addEventListener('input',renderList);$('filter').addEventListener('change',renderList);
 $('users').addEventListener('click',e=>{const button=e.target.closest('[data-user]');if(button)choose(button.dataset.user);});
 $('add').addEventListener('click',()=>{if(busy||!discard())return;if(dirty())select(selected);$('add-error').textContent='';$('add-form').reset();$('add-dialog').showModal();});
 $('add-cancel').addEventListener('click',()=>{if(!busy)$('add-dialog').close();});
 $('add-dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 $('add-form').addEventListener('submit',createUser);
 $('editor').addEventListener('input',e=>{if(e.target.id==='uam-name'){draft.name=e.target.value;updateControls();}});
 $('editor').addEventListener('change',e=>{
  if(!draft||busy||!canManage())return;
  if(e.target.id==='uam-active'){draft.active=e.target.checked;updateControls();return;}
  const {module,level,group,bulk}=e.target.dataset;
  if(module){setPermission(module,level,e.target.checked);syncPermissions();}
  if(bulk){for(const m of modules.filter(m=>m.group===group&&(bulk!=='edit'||m.editable!==false)))setPermission(m.id,bulk,e.target.checked);syncPermissions();}
 });
 $('editor').addEventListener('toggle',e=>{if(!e.target.matches('details[data-group]'))return;if(e.target.open)expanded.add(e.target.dataset.group);else expanded.delete(e.target.dataset.group);},true);
 $('editor').addEventListener('click',e=>{const action=e.target.closest('[data-uam-action]')?.dataset.uamAction;if(action==='save')save();if(action==='cancel'&&!busy&&discard()){select(selected);message('Changes cancelled.');}if(action==='remove')removeUser();});
}
function renderOverview(){const active=users.filter(u=>u.active).length;$('kpis').innerHTML=[['users','Total Users',users.length],['user-check','Active Users',active],['user-off','Inactive Users',users.length-active]].map(([icon,label,value])=>`<div class="uam-kpi"><i class="ti ti-${icon}" aria-hidden="true"></i><div><strong>${value}</strong><span>${label}</span></div></div>`).join('');}
function renderList(){const q=$('search').value.trim().toLowerCase(),filter=$('filter').value;const list=users.filter(u=>(!q||[u.name,u.email].some(v=>v.toLowerCase().includes(q)))&&(filter==='all'||u.active===(filter==='active')));
 $('users').innerHTML=list.map(u=>`<button type="button" class="uam-user" data-user="${esc(u.email)}" aria-label="Select ${esc(u.name)}" aria-pressed="${u.email===selected}" ${busy?'disabled':''}><span class="uam-avatar" aria-hidden="true">${esc(initials(u.name))}</span><span class="uam-user-text"><b>${esc(u.name)}${u.email===user.email?' · You':''}</b><small>${esc(u.email)}</small></span><span class="uam-dot ${u.active?'active':''}" title="${u.active?'Active':'Inactive'}"></span></button>`).join('')||'<div class="uam-empty">No users match your search.</div>';
 $('list-count').textContent=`${list.length} of ${users.length} users`;
}
function note(m){if(m.editable===false)return 'Read-only module · no editing actions available.';if(m.id.startsWith('reports_'))return 'Actions also require View Reports and its Edit permission.';if(m.id==='reports')return 'Edit enables report actions when their individual permissions are granted.';if(m.id==='admin')return 'Edit allows this user to manage accounts and permissions.';return '';}
function renderEditor(){if(!draft){$('editor').innerHTML='<div class="uam-empty">Select a user to configure their access.</div>';return;}
 const u=users.find(u=>u.email===selected),disabled=canManage()?'':'disabled';
 $('editor').innerHTML=`<div class="uam-editor-head"><span class="uam-avatar" aria-hidden="true">${esc(initials(u.name))}</span><div><h3>${esc(u.name)}</h3><p class="uam-muted">Configure account and module permissions</p></div><span class="uam-badge ${u.active?'':'inactive'}">${u.active?'Active account':'Inactive account'}</span></div>
 <div class="uam-account"><label class="uam-field" for="uam-name">Full name<input class="adm-inp" id="uam-name" value="${esc(draft.name)}" required maxlength="200" ${disabled}></label><label class="uam-field">Work email<input class="adm-inp" value="${esc(u.email)}" type="email" readonly aria-label="Selected user email"></label><label class="uam-active"><input type="checkbox" id="uam-active" ${draft.active?'checked':''} ${u.email===user.email||!canManage()?'disabled':''}> Active account <span class="uam-muted">${u.email===user.email?'You cannot deactivate your own account here.':'Inactive users cannot sign in.'}</span></label></div>
 <div class="uam-permissions"><div class="uam-permissions-title">Module permissions</div><p class="uam-muted">View opens a module. Edit enables its supported actions and requires View.</p>${canManage()?'':'<p class="uam-muted">Your access to user management is read-only.</p>'}<div class="uam-groups">${[...new Set(modules.map(m=>m.group))].map(group=>{
 const groupModules=modules.filter(m=>m.group===group);
 return `<details class="uam-group" data-group="${esc(group)}" ${expanded.has(group)?'open':''}><summary><i class="ti ti-${groupIcons[group]||'folder'}" aria-hidden="true"></i> ${esc(group)} <small>${groupModules.length} modules</small></summary><div class="uam-bulk"><label><input type="checkbox" data-bulk="view" data-group="${esc(group)}" aria-label="Select All View in ${esc(group)}" ${disabled}> Select All View</label><label><input type="checkbox" data-bulk="edit" data-group="${esc(group)}" aria-label="Select All Edit in ${esc(group)}" ${disabled}> Select All Edit</label></div><div class="uam-perm-head"><span>Module</span><span>View</span><span>Edit</span></div>${groupModules.map(m=>`<div class="uam-perm-row" data-permission="${m.id}"><div>${esc(m.label)}${note(m)?`<small id="uam-note-${m.id}">${esc(note(m))}</small>`:''}</div><label><input type="checkbox" data-module="${m.id}" data-level="view" aria-label="View ${esc(m.label)}" ${disabled}></label><label><input type="checkbox" data-module="${m.id}" data-level="edit" aria-label="Edit ${esc(m.label)}" ${note(m)?`aria-describedby="uam-note-${m.id}"`:''} ${!canManage()||m.editable===false?'disabled':''}></label></div>`).join('')}</details>`;
 }).join('')}</div></div><div class="uam-footer"><p id="uam-dirty" aria-live="polite"></p><div class="uam-footer-actions"><button class="btn" data-uam-action="cancel">Cancel</button><button class="btn btn-add" data-uam-action="save">Save Changes</button></div></div>${canManage()&&u.email!==user.email?'<button class="uam-remove" data-uam-action="remove">Remove user</button>':''}`;
 syncPermissions();
}
function setPermission(id,level,value){draft.perms[id][level]=value;if(level==='edit'&&value)draft.perms[id].view=true;if(level==='view'&&!value)draft.perms[id].edit=false;}
function syncPermissions(){root.querySelectorAll('[data-module][data-level]').forEach(input=>{input.checked=!!draft.perms[input.dataset.module][input.dataset.level];});
 root.querySelectorAll('[data-bulk]').forEach(input=>{const level=input.dataset.bulk,list=modules.filter(m=>m.group===input.dataset.group&&(level!=='edit'||m.editable!==false)),n=list.filter(m=>draft.perms[m.id][level]).length;input.checked=list.length>0&&n===list.length;input.indeterminate=n>0&&n<list.length;input.disabled=busy||!canManage()||!list.length;});updateControls();}
function updateControls(){const changed=dirty();if($('dirty'))$('dirty').textContent=busy?'Saving changes…':changed?'Unsaved changes':canManage()?'All changes saved':'Read-only access';
 root.querySelectorAll('[data-uam-action="save"]').forEach(b=>b.disabled=busy||!canManage()||!changed||!draft.name.trim());root.querySelectorAll('[data-uam-action="cancel"]').forEach(b=>b.disabled=busy||!changed);$('add').disabled=busy||!canManage()||!loaded;
}
async function save(){if(busy||!dirty()||!canManage())return;busy=true;renderList();root.querySelectorAll('#uam-editor input, #uam-editor button').forEach(e=>e.disabled=true);updateControls();
 try{const before=users.find(u=>u.email===selected);const result=await api('/api/admin/users/'+encodeURIComponent(selected),'PUT',{...draft,updatedAt:before.updatedAt});users=users.map(u=>u.email===selected?result.user:u);busy=false;select(selected);renderOverview();message('Changes saved for '+result.user.name+'.');window.lenogToast?.('Access settings saved');if(selected===user.email)setTimeout(()=>location.reload(),900);}
 catch(e){busy=false;renderList();renderEditor();message(e.message,true);}
}
async function createUser(e){e.preventDefault();if(busy||!canManage())return;busy=true;$('create').disabled=true;$('add-cancel').disabled=true;
 try{const perms=Object.fromEntries(modules.map(m=>[m.id,{view:false,edit:false}]));const result=await api('/api/admin/users','POST',{name:$('new-name').value.trim(),email:$('new-email').value.trim(),perms});users.push(result.user);users.sort((a,b)=>a.name.localeCompare(b.name));busy=false;$('add-dialog').close();select(result.user.email);renderOverview();message('User added. Choose their permissions and save changes.');}
 catch(e){$('add-error').textContent=e.message;}
 finally{busy=false;$('create').disabled=false;$('add-cancel').disabled=false;updateControls();}
}
async function removeUser(){
 if(busy||!canManage()||selected===user.email||!discard())return;
 const u=users.find(u=>u.email===selected);
 if(!u||!confirm('Remove '+u.name+' from the access list immediately? Their activity history will be kept.'))return;
 busy=true;renderList();updateControls();
 root.querySelectorAll('#uam-editor input, #uam-editor button').forEach(e=>e.disabled=true);
 try{
  await api('/api/admin/users/'+encodeURIComponent(u.email),'DELETE');
 }catch(e){
  busy=false;renderList();renderEditor();message(e.message,true);return;
 }
 users=users.filter(entry=>entry.email!==u.email);
 busy=false;select(users[0]?.email);renderOverview();
 const confirmation=u.name+' removed from CRM access. No further save needed.';
 message(confirmation);
 window.lenogToast?.('User removed from CRM access');
}
async function load(){if(!window.lenogCanView?.('admin'))return;if(loaded){renderOverview();renderList();return;}const version=++loadVersion;message('Loading users…');try{const result=await api('/api/admin/users');if(version!==loadVersion)return;users=result.users;modules=result.modules;loaded=true;renderOverview();select(users[0]?.email);message('');}catch(e){message(e.message,true);}}
mount();renderOverview();renderList();renderEditor();RENDERERS['admin-access']=load;
const originalNav=window.nav;window.nav=function(view){if(curModule==='admin-access'&&view!=='admin-access'&&dirty()){if(!discard())return;select(selected);}return originalNav.apply(this,arguments);};
for(const name of ['openTradingView','openTenderWinView','admSignOut']){const original=window[name];window[name]=function(){if(curModule==='admin-access'&&dirty()){if(!discard())return;select(selected);}return original.apply(this,arguments);};}
window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue='';}});
// The existing sidebar listeners resolve nav dynamically. No authentication flow changes.
})();
