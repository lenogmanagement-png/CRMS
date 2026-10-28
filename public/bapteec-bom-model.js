(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.BapteecBomModel=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const fields=['no','serial','drawing','tag','model','partName','partNo','materials','remark'];
  const normalize=value=>String(value??'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  function select(records,query='',filters={}){
    const q=normalize(query);
    return records.filter(r=>(!q||fields.some(f=>normalize(r[f]).includes(q)))&&Object.entries(filters).every(([field,value])=>!value||String(r[field]??'')===(value==='__blank__'?'':value)));
  }
  function equipment(records,matching){
    const matches=new Set(matching.map(r=>r.id)),groups=new Map();
    for(const record of records){
      const key=normalize(record.serial);
      if(!groups.has(key))groups.set(key,{key,serial:record.serial,records:[],matching:0});
      const group=groups.get(key);group.records.push(record);if(matches.has(record.id))group.matching++;
    }
    return [...groups.values()].filter(g=>g.matching).map(g=>({...g,
      metadata:Object.fromEntries(['tag','drawing','model'].map(f=>[f,[...new Set(g.records.map(r=>r[f]||'')).values()]]))
    }));
  }
  return {fields,normalize,select,equipment};
});
