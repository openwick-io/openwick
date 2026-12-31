# Auth design: one-click "Connect" with Google / GitHub (brokered)

Status: **app side implemented (web redirect, device code, API token, desktop loopback + keychain client code, Connect dialog,
mock platform `pnpm dev:platform`, e2e `e2e/auth.spec.ts`); the real platform endpoints (section 5) and the desktop
Tauri commands are tracked separately. The loopback flow is unit-tested with a mocked `invoke`, not yet end-to-end
in a built desktop app.** Goal: one click in the app signs you in with Google or GitHub and
connects you to the Openwick marketplace, while the app itself stays open source, local-first and fully usable
without an account.

## 1. Principles

1. **Brokered.** The app never talks to Google or GitHub. The Openwick platform (the marketplace backend)
   is the only OAuth client of those providers. Provider client secrets live on the server only.
2. **The client is public.** Anyone can read and patch this app, so nothing in it is a secret and nothing
   in it enforces payment. Entitlements (who owns / subscribes to what) are checked by the server on every
   request that returns paid content or signals.
3. **Local-first stays.** No account is needed to chart, draw, write scripts or backtest. Login only unlocks
   marketplace features (buy, subscribe, signal feed; the app saves drafts, publishing is done on the website).
4. **Minimal data.** Email, provider id, display name and avatar. No provider tokens kept after login. No telemetry.
5. **Reuse what exists.** The app already has a marketplace client with two modes (`apps/app/src/market/http.ts`):
   _web_ (session cookie on the platform's domain, `loginUrl(redirect)`) and _token_ (an `owk_…` API token pasted
   from the dashboard, sent as `Authorization: Bearer`). The new flow is a third way to obtain the same
   `owk_…` token without pasting, so everything downstream (`HttpMarketClient`, `useMarketplace`) is unchanged.

## 2. Actors

| Actor        | Role                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------ |
| **App**      | Web build (openwick.io/app or self-hosted) or Tauri desktop. A _public client_.                                    |
| **Platform** | Marketplace backend at `https://openwick.io` (`/api/v1/...`, user table, tiers, signals). Owns accounts and OAuth. |
| **IdPs**     | Google (OIDC) and GitHub (OAuth 2). Only the platform talks to them.                                               |

The platform repo is separate from this one, so §5 is the contract it must implement.

## 3. Flows

### 3.1 Desktop (Tauri): system browser + loopback + PKCE

```
App                              System browser                    Platform                     IdP
 │ generate code_verifier (43–128 random chars), state, port
 │ start loopback server on 127.0.0.1:<random port> (3 min timeout)
 │ open ──────────────────────►  GET /oauth/authorize
 │   ?client_id=openwick-app            ?response_type=code&code_challenge=S256(verifier)
 │   &redirect_uri=http://127.0.0.1:PORT/callback&state=…&device_name=…
 │                                       │  user picks Google / GitHub ──────────────────────────►│
 │                                       │◄──────────────── IdP login + consent ──────────────────│
 │                                       │  platform links/creates account, creates auth code
 │◄──── 302 http://127.0.0.1:PORT/callback?code=…&state=… ──│
 │ check state; show "You can close this tab"
 │ POST /oauth/token {code, code_verifier, redirect_uri} ───────────────────►│
 │◄──── {access_token (owk_…), expires_in, refresh_token, user} ────────────│
 │ store in OS keychain; HttpMarketClient({token}) is now connected
```

- Loopback uses the exact redirect `http://127.0.0.1:<port>/callback` (RFC 8252). The platform accepts any port on
  `127.0.0.1` for `client_id=openwick-app` but nothing else (no wildcards, no `localhost` hostname, no other hosts).
- Fallback if a port can't be bound: custom scheme `openwick://auth/callback` (registered by Tauri's deep-link plugin).
- The loopback server closes after the request with the right `state`. It ignores everything else, so another program on
  the computer cannot end the sign-in.

### 3.2 Web build: redirect (cookie session)

The existing `loginUrl(redirect)` flow stays: the browser goes to `…/login?redirect=<app url>`, the platform
sets an `HttpOnly; Secure; SameSite=Lax` session cookie on its own domain, and `HttpMarketClient` calls with
`credentials: 'include'`. The `/login` page offers Google, GitHub (and email). Self-hosted web builds on another
origin can't share the cookie; they use 3.3.

### 3.3 Anywhere without a browser round-trip: device code (also for Linux headless / self-hosted web)

`POST /oauth/device` → `{device_code, user_code, verification_uri, interval}`. The app shows the short code and
link ("Go to openwick.io/device and enter ABCD-EFGH"), polls `POST /oauth/token` with the device code
(`authorization_pending` / `slow_down` per RFC 8628) and gets the same token response. Also offered as a
"Sign in on another device" link in the Connect dialog.

### 3.4 Manual token (kept)

Power users keep pasting an `owk_…` token created at `/dashboard/tokens`. It remains a first-class path, useful
for scripts and CI. These tokens are long-lived, scoped, individually revocable.

## 4. Tokens

| Token              | Format                                 | Lifetime                                                       | Where it is kept                                                                                  |
| ------------------ | -------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Access token       | `owk_…` (opaque, ≥ 256 bit)            | 1 hour                                                         | memory only                                                                                       |
| Refresh token      | `owkr_…` (opaque, single use, rotated) | 30 days, sliding; reuse of an old one revokes the whole family | OS keychain (desktop)                                                                             |
| API token (manual) | `owk_…`                                | until revoked                                                  | wherever the user keeps it; in the app: keychain (desktop) / `localStorage` (web, with a warning) |

- The server stores only a hash (SHA-256) of every token.
- Scopes (initial): `read:profile`, `read:library` (purchases), `read:feed` (signals), `run:scripts`
  (saves scripts as drafts), `publish` (creator actions). The app asks for the first four and never requests `publish`:
  publishing is done on the website only.
- A refresh failure (revoked/expired) drops the app back to the signed-out state with a toast; local data is untouched.
- **Phone storage:** a file in the app's private data directory. On Android each value is encrypted with a key from the
  Android Keystore that cannot leave the phone (`SecureStore.kt`, called from `src-tauri/src/auth.rs`); tokens that an
  older app version stored are encrypted when they are read. The file is not part of backups.
- **One more permission:** account sync has its own scope. The app then opens `/oauth/authorize` with `user=<id>` of its
  account. A browser that is signed in to the same account on the website only shows "Allow sync for this device?"; in
  every other case the user signs in. Cancelling leaves the app signed in as before.
- **Desktop storage:** the OS keychain (Secret Service / libsecret on Linux, Keychain on macOS, Credential Manager on
  Windows) through a small Tauri command. If no keychain is available, ask before falling back to a file in the app
  config dir with mode `0600`.

## 5. Platform contract (what the backend must provide)

Base: `https://openwick.io`. All bodies JSON except where the OAuth RFCs say form-encoded. HTTPS only.

| Endpoint                                                                                         | Purpose                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /oauth/authorize`                                                                           | Starts the flow (3.1). Params: `client_id`, `response_type=code`, `redirect_uri`, `code_challenge`, `code_challenge_method=S256`, `state`, optional `device_name`, `scope`. Shows the login page; after login and a one-time consent screen ("Openwick on _device_ wants to read your library and signals") redirects with `code`. |
| `POST /oauth/token`                                                                              | `grant_type=authorization_code` (+ `code_verifier`, `redirect_uri`), `refresh_token`, or `urn:ietf:params:oauth:grant-type:device_code`. Returns `{access_token, token_type:"Bearer", expires_in, refresh_token, scope, user}` where `user` is the existing `User` shape.                                                          |
| `POST /oauth/device`                                                                             | Device flow start (3.3).                                                                                                                                                                                                                                                                                                           |
| `POST /oauth/revoke`                                                                             | Revoke a refresh/access token (used by "Sign out").                                                                                                                                                                                                                                                                                |
| `GET /auth/google/start`, `/auth/google/callback`, `/auth/github/start`, `/auth/github/callback` | Platform-side IdP handlers used by `/login` and `/oauth/authorize`.                                                                                                                                                                                                                                                                |
| `GET /api/v1/me`                                                                                 | Existing; must accept the Bearer token.                                                                                                                                                                                                                                                                                            |
| `GET /api/v1/sessions` / `DELETE /api/v1/sessions/:id`                                           | List and revoke signed-in devices (token families), shown in the dashboard.                                                                                                                                                                                                                                                        |
| `DELETE /api/v1/me`                                                                              | Delete account and all personal data.                                                                                                                                                                                                                                                                                              |

Rules the platform enforces:

- `code`: single use, bound to `client_id`, `redirect_uri` and the PKCE challenge, expires in 60 s.
- Reject `redirect_uri` that isn't exactly the registered loopback/deep-link/web origin for that client. Validate the
  `redirect=` parameter of `/login` against an allow-list of own origins (no open redirect).
- Google: OIDC, scopes `openid email profile`, require `email_verified=true`, verify the ID token signature, `aud`,
  `iss`, `nonce`. GitHub: scopes `read:user user:email`, use the **primary verified** email from `/user/emails`.
- Account linking: identities are `(provider, provider_user_id)`. A new identity is linked to an existing account only when its
  verified email matches **and** the user proves control of the existing account (signed in to it, or an email
  confirmation link). Never auto-merge on an unverified email.
- Rate-limit `/oauth/*` and login per IP and per account; add Cloudflare Turnstile on the email/password path.
- CSRF: `state` on every redirect leg, `SameSite=Lax` cookies, CSRF token on state-changing cookie-authenticated calls.
- CORS: `/api/v1` allows the app origins with `Authorization`; cookie calls only from the first-party origin.
- Audit log of sign-ins, token creation/revocation (user-visible in the dashboard).

## 6. App changes (when implementing)

| Area                                | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/app/src/market/auth.ts` (new) | `AuthSession` interface: `signIn(method)`, `signOut()`, `current()`, `onChange()`, `accessToken()` (refreshes when < 60 s left). Implementations: `LoopbackAuth` (desktop), `RedirectAuth` (web cookie), `DeviceAuth`, `ManualTokenAuth`, `MockAuth` (tests). PKCE helpers in a pure module with vitest tests (RFC 7636 vectors).                                                                                                                                                |
| `apps/app/src-tauri`                | Commands: `auth_begin_loopback` (binds `127.0.0.1:0`, returns port, resolves with `code` + `state`), `keychain_get/set/delete`. Capability limited to these commands. CSP `connect-src` already needs the platform origin added.                                                                                                                                                                                                                                                 |
| `market/http.ts`                    | `token` option accepts a getter so refreshed tokens are used; one retry on 401 after refresh.                                                                                                                                                                                                                                                                                                                                                                                    |
| `state/useMarketplace.ts`           | Drives `connected / signed-out / refreshing / error` from `AuthSession`.                                                                                                                                                                                                                                                                                                                                                                                                         |
| UI                                  | The **Sign in** button opens one dialog with a single **Sign in** button (Openwick's own sign-in page offers email, Google and GitHub), "Sign in on another device", "Use an API token". Signed in: avatar menu with username, "Manage account", "Sign out". Marketplace tab and Library "Marketplace" section light up immediately; installed marketplace scripts sync. All elements get `data-testid`s (`auth-connect-openwick`, `auth-device`, `auth-token`, `auth-signout`). |
| Settings → Advanced                 | Platform URL (default `https://openwick.io`) for self-hosters and local development.                                                                                                                                                                                                                                                                                                                                                                                             |

Nothing outside `market/` and the Connect dialog imports auth code, so the open-source app builds and runs with
the platform URL pointing nowhere.

## 7. Local development against a platform

`pnpm dev:platform` (port 4390) starts a tiny mock platform (Node, in `e2e/mock-platform/`) implementing §5 with a
fake IdP page ("Sign in as test-user"), no secrets, no network. The Playwright suite and the agent loop use it.
Open the app with `?platform=http://localhost:4390` (only servers on this computer, except in developer builds; remembered in local storage; also Settings → Advanced → Platform URL).
Tests: `node --test e2e/mock-platform/tokens.test.mjs` (token logic, part of `pnpm test`) and `e2e/auth.spec.ts`.
The mock adds `/__test/*` hooks (reset, expire-access, config, approve-device, state) that the real platform never has.
The existing `?mockmarket=1` mode stays for UI-only work. Real-network tests are not allowed (.github/CONTRIBUTING.md).

## 8. Threat model (short)

| Threat                                                   | Mitigation                                                                                                             |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Another local app steals the code from the loopback port | PKCE (code is useless without the verifier), `state`, listener that ignores other requests, 60 s code lifetime         |
| Phishing page imitating the Connect flow                 | The app only opens the configured platform origin; consent screen shows device name; sessions list lets users revoke   |
| Stolen refresh token                                     | Single-use rotation with reuse detection revokes the family; keychain storage                                          |
| Patched client skips entitlement checks                  | Entitlements are only server-side; paid scripts run on the server (`run:scripts`) and signals are authorised per token |
| XSS in the web app reads tokens                          | Web build prefers HttpOnly cookie mode; strict CSP; no tokens in URLs; manual tokens in `localStorage` carry a warning |
| Account takeover via IdP email change / unverified email | Link on verified email only + proof of control; identities keyed by provider id                                        |
| Open redirect via `redirect=`                            | Exact allow-list of own origins                                                                                        |
| Leaking user data                                        | Minimal fields; delete-account endpoint; no analytics                                                                  |

## 9. Rollout

1. **Platform:** OAuth endpoints + Google/GitHub login + token model + consent screen (§5). Needs a Google OAuth
   client and a GitHub OAuth app with the platform's callback URLs (secrets in the platform's secret store only).
2. **App, web:** device-code + manual token UI, `AuthSession`, token getter in `HttpMarketClient`, mock platform and e2e.
3. **App, desktop:** loopback + keychain commands, deep-link fallback, avatar menu.
4. **Hardening:** sessions page, account deletion, rate limits, audit log, security review (`/security-review`).

## 10. Open questions

- Is email/password also offered, or only Google and GitHub (simpler, no password storage)?
- Which scopes do paid-script runs need, and do free community scripts ever touch the platform (current answer: no)?
- Should "Connect" also offer opt-in cloud sync of the workspace (drawings, scripts)? Not part of this design.

## 11. Implementation notes: Rust

Logic is in `crates/core/src/auth.rs` (no Tauri, unit-tested with `cargo test -p openwick-core`); the Tauri glue is
`apps/app/src-tauri/src/auth.rs`. Commands are gated by `allow-*` permissions generated from `build.rs` and listed in
`capabilities/default.json`. Arguments are camelCase at the JS boundary.

| Command                                        | Behaviour                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auth_loopback_start({timeoutSecs}) -> {port}` | Binds `127.0.0.1:<random>` (never `0.0.0.0`), serves from a background thread. Timeout is clamped to 1..600 s. A new start cancels the previous attempt (one attempt at a time).                                                                                                                                                                             |
| `auth_loopback_wait({state}) -> {code,state}`  | Awaits the active attempt. Errors (string) on timeout, cancellation, `error=` (message includes `error_description`), missing `code`/`state`, or state mismatch (constant-time compare). Consumes the attempt: call `start` again to retry.                                                                                                                  |
| `keychain_get/set/delete({key[,value]})`       | OS keychain via `keyring` 3 (service `io.openwick.app`; Linux Secret Service over D-Bus, macOS Keychain, Windows Credential Manager). Keys must match `auth.[a-z0-9._-]{1,64}`; values max 16 KiB. `get` returns `null` if absent; `delete` of a missing key succeeds. No keychain: error string starting `keychain unavailable:`. No file fallback in Rust. |
| `open_external({url})`                         | Opens the system browser (`opener` crate). Only `https://` and `http://127.0.0.1` / `http://localhost` (optional port); no userinfo, whitespace or control chars.                                                                                                                                                                                            |

Loopback server details: request head capped at 8 KiB with a 5 s read timeout per connection; only `GET /callback` is
a callback. Stray requests (other path 404, other method 405, malformed or oversized 400) get an error response and
do not consume the attempt, so a favicon fetch cannot break sign-in. The first real callback (success, `error=`, or
missing `code`/`state`) is answered with a small dark self-contained page (no external resources, `no-store`,
restrictive CSP) and the listener closes immediately; no second connection is ever accepted.

## 11. Implementation notes (app)

- Code: `apps/app/src/market/{pkce,auth,platform}.ts`, `state/useAuth.ts`, `components/AuthDialog.tsx`.
- Web standalone sign-in is authorization code + PKCE with a full-page redirect back to the app
  (`redirect_uri` = app origin + path); the pending verifier/state live in `sessionStorage` and are single use.
  The platform must therefore allow the web app origin as a redirect URI (the mock allows `http://localhost:*`).
  Embedded in the platform origin the app keeps cookie mode (`/login?redirect=...&provider=...`).
- The app sends an optional `provider=google|github` hint to `/oauth/authorize`; the platform may ignore it.
- The access token is read through a getter by `HttpMarketplaceClient`; a 401 triggers one refresh and one retry.
  A proactive refresh runs about 60 s before expiry.
- Web never persists the refresh token unless the user ticks "Keep me signed in on this browser".
- Cookie-mode sign-out calls `POST /api/v1/auth/logout` (assumed; not yet in section 5).
- The existing app calls `GET /api/v1/auth/me`; section 5 lists `/api/v1/me`. The mock serves both.
