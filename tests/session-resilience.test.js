'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(m => m[1]).find(s => s.includes("var SESSION_KEY='lenog_session_email'"));

for (const status of [401,403,500,502,503,504]) {
  test(`saved sign-in ${status === 401 || status === 403 ? 'is cleared for authorization rejection' : 'survives temporary service failure'} (${status})`, () => {
    const data = new Map([['lenog_session_email','existing@example.test']]);
    const localStorage = { getItem:k=>data.get(k)||null, setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k) };
    class XMLHttpRequest { open() {} setRequestHeader() {} send() { this.status=status; this.responseText='{}'; } }
    const window = {};
    vm.runInNewContext(script,{window,localStorage,XMLHttpRequest});
    assert.equal(data.has('lenog_session_email'), ![401,403].includes(status));
    assert.equal(window.__LENOG_USER__,null,'a saved identity never grants access while auth is unavailable');
    if (status>=500) assert.match(window.__LENOG_AUTH_ERROR__,/temporarily unavailable/);
  });
}

test('a network interruption preserves saved sign-in without granting access', () => {
  const data=new Map([['lenog_session_email','existing@example.test']]);
  const localStorage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  class XMLHttpRequest { open(){} send(){throw Error('Network disconnected');} }
  const window={};vm.runInNewContext(script,{window,localStorage,XMLHttpRequest});
  assert.equal(data.get('lenog_session_email'),'existing@example.test');
  assert.equal(window.__LENOG_USER__,null);
});
