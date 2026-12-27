import test from "node:test";
import assert from "node:assert/strict";
import { handleAdmin, isAdminAuthenticated } from "../src/devices.js";
import { makeDb } from "./helpers/d1.js";

test("admin login creates a persistent HttpOnly cookie accepted by admin APIs", async () => {
  const env = { ADMIN_TOKEN: "correct-secret", DB: makeDb() };
  const login = await handleAdmin(new Request("https://clientradar.test/api/admin/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "correct-secret" })
  }), env, "/api/admin/login");
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie");
  assert.match(setCookie, /cr_admin_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Max-Age=31536000/);
  const cookie = setCookie.split(";")[0];
  const request = new Request("https://clientradar.test/api/admin/session", { headers: { cookie } });
  assert.equal(await isAdminAuthenticated(request, env), true);
  const session = await handleAdmin(request, env, "/api/admin/session");
  assert.equal(session.status, 200);
});

test("admin login rejects wrong password and logout clears the session cookie", async () => {
  const env = { ADMIN_TOKEN: "correct-secret", DB: makeDb() };
  const denied = await handleAdmin(new Request("https://clientradar.test/api/admin/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "wrong-secret" })
  }), env, "/api/admin/login");
  assert.equal(denied.status, 401);
  const logout = await handleAdmin(new Request("https://clientradar.test/api/admin/logout", { method: "POST" }), env, "/api/admin/logout");
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
});


test("main app admin token remains valid when a separate panel password is configured", async () => {
  const env = { ADMIN_TOKEN: "app-secret", PANEL_PASSWORD: "panel-secret", DB: makeDb() };
  const appRequest = new Request("https://clientradar.test/api/stats", {
    headers: { "x-admin-token": "app-secret" }
  });
  assert.equal(await isAdminAuthenticated(appRequest, env), true);

  const wrongAppToken = new Request("https://clientradar.test/api/stats", {
    headers: { "x-admin-token": "panel-secret" }
  });
  assert.equal(await isAdminAuthenticated(wrongAppToken, env), false);

  const panelLogin = await handleAdmin(new Request("https://clientradar.test/api/admin/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "panel-secret" })
  }), env, "/api/admin/login");
  assert.equal(panelLogin.status, 200);
});
