import test from 'node:test';
import assert from 'node:assert/strict';
import {redactObject,redactHeaders,safeUrl} from '../src/security.js';
test('redacts credential-like JSON keys recursively',()=>{const x=redactObject({user:'alice',access_token:'abc',nested:{password:'pw',ok:1}});assert.equal(x.access_token,'[REDACTED]');assert.equal(x.nested.password,'[REDACTED]');assert.equal(x.nested.ok,1)});
test('redacts sensitive headers but preserves header names',()=>{const x=redactHeaders({authorization:'Bearer secret',accept:'application/json'});assert.equal(x.authorization,'[REDACTED]');assert.equal(x.accept,'application/json')});
test('redacts secret query parameter values',()=>{const u=safeUrl('https://a.test/path?access_token=secret&page=2');assert.match(u,/access_token=%5BREDACTED%5D/);assert.match(u,/page=2/) });
