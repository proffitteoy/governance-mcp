import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { authenticateActions } from "../src/actions-auth.mjs";
import { serviceIdentity } from "../src/deployment.mjs";

const {privateKey,publicKey} = generateKeyPairSync("rsa",{modulusLength:2048});
const jwk = {...publicKey.export({format:"jwk"}),kid:"test",use:"sig"};
const released = {revision:"a".repeat(40),environment:"production"};
const now = 2000000;
const claims = {iss:"https://token.actions.githubusercontent.com",aud:serviceIdentity.audience,
  repository:serviceIdentity.repository,repository_id:serviceIdentity.repositoryId,repository_owner_id:serviceIdentity.ownerId,
  ref:"refs/heads/main",sub:`repo:proffitteoy@${serviceIdentity.ownerId}/governance-mcp@${serviceIdentity.repositoryId}:ref:refs/heads/main`,
  workflow_ref:`${serviceIdentity.repository}/.github/workflows/production-acceptance.yml@refs/heads/main`,
  workflow_sha:released.revision,event_name:"workflow_run",iat:now-10,nbf:now-10,exp:now+300};
const token = claim => {
  const bytes = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const data = `${bytes({alg:"RS256",kid:"test"})}.${bytes(claim)}`;
  return `${data}.${sign("RSA-SHA256",Buffer.from(data),privateKey).toString("base64url")}`;
};
const check = (jwt,release=released) => authenticateActions(jwt,{released:release,now,getKeys:async()=>[jwk]});

test("only the deployed production workflow gets the short-lived evidence identity",async()=> {
  assert.equal(await check(token(claims)),true);
  assert.equal(await check(token({...claims,sub:`repo:${serviceIdentity.repository}:ref:refs/heads/main`})),true);
  assert.equal(await check(token({...claims,sub:claims.sub.replace(serviceIdentity.repositoryId,"1")})),false);
  for (const [field,value] of Object.entries({aud:"https://other.example",repository_id:"1",repository_owner_id:"2",
    ref:"refs/pull/1/merge",workflow_ref:"untrusted",workflow_sha:"b".repeat(40),event_name:"pull_request",
    sub:"untrusted",iss:"https://other.example",exp:now-1,nbf:now+60,iat:now-601})) {
    assert.equal(await check(token({...claims,[field]:value})),false,field);
  }
  assert.equal(await check(token(claims),{...released,environment:"preview"}),false);
  assert.equal(await check(`${token(claims).slice(0,-20)}AAAAAAAAAAAAAAAAAAAA`),false);
  assert.equal(await check("not.a.jwt"),false);
});
