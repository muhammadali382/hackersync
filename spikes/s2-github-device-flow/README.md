# Spike 2: GitHub Device Flow (RFC 8628) & Token Expiry

## Purpose
Empirically verify:
1. GitHub OAuth App Device Authorization Grant (RFC 8628) works directly from a WebExtension background script using OAuth App Client ID `Ov23liq07czKZzdMe8yA` with **zero client secret**.
2. With "Expire user access tokens" turned **OFF** in GitHub OAuth App settings, whether the token response includes `expires_in` or `refresh_token`, or provides standard non-expiring tokens.
3. The resulting access token works immediately on `GET https://api.github.com/user` to authenticate requests and check granted OAuth scopes.
4. **Security Check**: Token is stored **strictly in `browser.storage.local`**, never printed to logs or committed.

---

## How to Run

### Method A: Via `about:debugging` (Recommended)
1. Open Firefox and go to:
   ```
   about:debugging#/runtime/this-firefox
   ```
2. Click **"Load Temporary Add-on..."**
3. Browse to and select:
   ```
   /home/aiml/Documents/hackersync/spikes/s2-github-device-flow/manifest.json
   ```
4. Click the **HackerSync S2** toolbar icon to open the popup.

### Method B: Via `web-ext`
```bash
npx web-ext run --source-dir spikes/s2-github-device-flow
```

---

## Execution Steps

1. In the popup, choose the requested scope:
   - `read:user` (narrowest scope to verify authentication and read `/user`)
   - Or `repo` (if testing full repo scope)
2. Click **"Start Device Authorization"**.
3. A user code like `ABCD-EFGH` will appear. Click **"Copy Code"**, then click **"Open GitHub Activation Page"** (or visit `https://github.com/login/device`).
4. Paste the code into GitHub and click **Continue**, then approve access for the OAuth application.
5. Return to the extension popup. The background script polls every 5 seconds (respecting `slow_down` if received).
6. Once authorized, the popup displays the diagnostic result and calls `GET /user`.

---

## What to Report Back

Copy the JSON output displayed in the popup (or the answers to these questions):

```json
{
  "tokenStoredInStorageLocal": true,
  "tokenLength": <integer, e.g. 40>,
  "scopeGranted": "<e.g. read:user>",
  "hasExpiresIn": <true or false>,
  "expiresInValue": <null or number>,
  "hasRefreshToken": <true or false>,
  "userApiResult": {
    "httpStatus": <e.g. 200>,
    "login": "<your github username>",
    "headers": {
      "oauthScopes": "<scopes>",
      "rateLimitRemaining": "<number>"
    }
  }
}
```

> **IMPORTANT**:
> - Never print, log, or paste your raw access token!
> - The popup output only shows `tokenLength` and non-sensitive API headers.
