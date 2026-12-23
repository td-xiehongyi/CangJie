const el=id=>document.getElementById(id);
let access,actor;
async function api(path,body){
  const response=await fetch(path,{method:body?'POST':'GET',
    headers:{'content-type':'application/json',...(access?{authorization:['Bearer',access].join(' ')}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json();
  if(!response.ok)throw new Error('未能完成操作，请核对权限和库存。');
  return data;
}
function busy(disabled){
  el('workspace').dataset.ready=String(!disabled);
  for(const control of document.querySelectorAll('button,input'))control.disabled=disabled;
}
async function perform(fn){
  if(el('workspace').dataset.ready==='busy')return;
  busy(true);el('workspace').dataset.ready='busy';el('message').textContent='';
  try{await fn();await reload();busy(false);}
  catch(e){busy(false);el('workspace').dataset.ready='error';el('message').textContent=e.message;}
}
async function reload(){
  const result=await api('/api/requests');
  el('stock').textContent=result.stock;
  el('records').replaceChildren();
  el('empty').hidden=result.records.length!==0;
  for(const row of result.records){
    const tr=document.createElement('tr');
    tr.dataset.id=row.id;
    for(const name of ['id','owner','quantity','state']){
      const td=tr.insertCell();td.dataset.field=name;td.textContent=row[name];
    }
    const cell=tr.insertCell();
    if(actor.role==='reviewer'&&row.state==='待审核'){
      for(const [label,action] of [['批准','approve'],['驳回','reject']]){
        const b=document.createElement('button');
        b.textContent=label;b.dataset.decision=action;
        b.onclick=()=>perform(()=>api('/api/requests/'+row.id+'/'+action,{}));
        cell.append(b);
      }
    }else cell.textContent='—';
    el('records').append(tr);
  }
}
el('login').onsubmit=event=>{
  event.preventDefault();
  void perform(async()=>{
    const r=await api('/api/login',{username:el('username').value,password:el('password').value});
    el('password').value='';access=r.access;
    actor=await api('/api/me');
    el('actor').textContent=actor.username;
    el('role').textContent={reviewer:'审核员',applicant:'申请人',viewer:'只读成员'}[actor.role];
    el('role').dataset.value=actor.role;
    el('apply').hidden=actor.role!=='applicant';
    el('login').hidden=true;el('workspace').hidden=false;
  });
};
el('apply').onsubmit=event=>{
  event.preventDefault();
  void perform(()=>api('/api/requests',{quantity:Number(el('quantity').value),key:crypto.randomUUID()}));
};
el('refresh').onclick=()=>perform(async()=>{});
