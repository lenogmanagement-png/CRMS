'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const handler=require('../runtime-errors');

for(const code of ['SQLITE_BUSY','SQLITE_LOCKED','SQLITE_IOERR_READ','SQLITE_READONLY','SQLITE_FULL','SQLITE_CANTOPEN','SQLITE_CORRUPT']) {
  test('database errors are safe JSON responses: '+code,()=>{
    const headers={};let result,status;
    const res={setHeader:(k,v)=>headers[k]=v,status:n=>{status=n;return res;},json:data=>result=data};
    handler({code,message:'SELECT private_business_value FROM private_table'}, {},res,()=>assert.fail('unexpected next'));
    assert.equal(status,code==='SQLITE_CORRUPT'?500:503);
    assert.equal(result.code,code);assert.equal(JSON.stringify(result).includes('private'),false);
    assert.equal(headers['Cache-Control'],'no-store');
    if(status===503)assert.equal(headers['Retry-After'],'2');
  });
}
