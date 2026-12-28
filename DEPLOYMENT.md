# Deployment

## Backend on Railway or another Node.js host

Set the service root to `backend/`. Provision PostgreSQL, apply the schema in `backend/sql/`, and configure these environment variables:

| Variable | Production setting |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | Use the port assigned by the host; the backend defaults to `5000` locally. |
| `DATABASE_URL` | The hosted PostgreSQL connection URL. Keep provider-supplied SSL query parameters if present. |
| `JWT_SECRET` | A private, non-placeholder value of at least 32 bytes. |
| `CORS_ORIGINS` | Comma-separated exact origins, including the deployed web origin and `https://localhost` for Capacitor Android. Wildcards are rejected in production. |
| `PGSSL` | Optional. Set to `true` to enable certificate-validated PostgreSQL TLS when using `PGHOST`/`PGPORT` settings. Otherwise leave unset/`false`; SSL settings in `DATABASE_URL` are honored. |
| `RAZORPAY_MODE` | The current integration supports `test` only. If enabled, also set non-placeholder `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. |

The Railway start command is `npm start` with the service root set to `backend/`. Configure `/health` as the health check; it returns `200` when PostgreSQL is reachable and `503` when it is not. The server binds to the host-provided `PORT`.

`backend/.env.example` lists the backend variables and local PostgreSQL fallback settings. Do not copy real credentials into source control.

## Signed Android release builds (Windows PowerShell)

Generate a local JKS keystore under your user profile, outside the repository. `keytool` prompts for the private passwords; do not put them in this command or commit them:

```powershell
keytool -genkeypair -v -keystore "$env:USERPROFILE\mobid-release.jks" -storetype JKS -alias mobid-release -keyalg RSA -keysize 2048 -validity 10000
```

From `frontend/`, copy the tracked template and edit the ignored local properties file:

```powershell
Copy-Item .\android\key.properties.example .\android\key.properties
notepad .\android\key.properties
```

Set `storeFile` to the absolute path of the keystore outside the repository (forward slashes are accepted), and replace the three placeholder values with the values used when generating the key. Never commit `key.properties`, `.jks`, or `.keystore` files.

Replace `https://api.yourdomain.com` in `src/environments/environment.prod.ts` with the deployed HTTPS API origin. Then build and sync without enabling the local HTTP override:

```powershell
Remove-Item Env:CAP_LOCAL_DEV -ErrorAction SilentlyContinue
npm run build
npx cap sync android
```

Build the signed APK for direct sideloading and the signed AAB for a future Google Play release:

```powershell
Push-Location .\android
.\gradlew.bat assembleRelease
.\gradlew.bat bundleRelease
Pop-Location
```

The outputs are `android/app/build/outputs/apk/release/app-release.apk` and `android/app/build/outputs/bundle/release/app-release.aab`. If `key.properties` is absent or does not reference a valid keystore, Gradle leaves release signing unconfigured; debug builds remain unaffected.

> **Pre-launch blocker:** Razorpay live mode is not enabled yet. Add and test live-mode support before accepting real payments.
