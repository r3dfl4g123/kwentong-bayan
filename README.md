# Kwentong Bayan

Web app para sa panonood ng mga video ng kuwentong-bayan, may super admin para sa pag-upload. Galing sa filename ang title, at sa video ang thumbnail. Walang kailangang i-install maliban sa Node.js 22.13 pataas.

## Patakbuhin

    ADMIN_PASSWORD='sariling-mahabang-password' npm start

- Site: http://localhost:3000
- Super admin: http://localhost:3000/admin

Sa Windows PowerShell: `$env:ADMIN_PASSWORD='sariling-mahabang-password'; npm start`

## Settings

| Variable | Gamit |
|---|---|
| `ADMIN_PASSWORD` | Kailangan, 10 characters pataas |
| `PORT` | Default 3000 |
| `MAX_VIDEO_MB` | Pinakamalaking video; default 500 |
| `DATA_DIR` | Lalagyan ng database, video, at thumbnails; default `data/` |
| `NODE_ENV=production` | Itakda kapag naka-HTTPS na |
| `TRUST_PROXY=1` | Itakda lang kung nasa likod ng reverse proxy ng host |

## Pag-publish

Pumili ng host na sumusuporta sa Node at may **persistent disk**. Ituro ang `DATA_DIR` sa disk na iyon; kung hindi, mawawala ang mga kuwento tuwing magde-deploy. I-backup ang buong `DATA_DIR` habang nakahinto ang app.

## Test

    npm test

## Railway

1. New Project, Deploy from GitHub repo.
2. Magdagdag ng Volume na `/data` ang mount path.
3. Variables: `ADMIN_PASSWORD` (sa Railway lang, huwag sa repo), `DATA_DIR=/data`, `NODE_ENV=production`, `TRUST_PROXY=1`.
4. Settings, Networking, Generate Domain.

## Bersyong Claude artifact

Nasa `online/index.html` ang hiwalay na bersyong tumatakbo sa Claude. Hindi ito ginagamit ng `npm start`, at hiwalay ang mga kuwento nito.
