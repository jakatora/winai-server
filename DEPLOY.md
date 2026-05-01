# WinAI Server — Deployment Guide

## Lokalne uruchomienie

```bash
cd winai-server
npm install
cp .env.example .env     # uzupełnij ANTHROPIC_API_KEY i JWT_SECRET
npm run dev              # http://localhost:3000
```

## Testowanie API

```bash
# Rejestracja
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"test@test.pl","password":"haslo123"}'

# Logowanie
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@test.pl","password":"haslo123"}'

# Mecze dnia (jako darmowy user)
curl http://localhost:3000/api/matches/today

# Mecze dnia (jako premium user — dołącz token z logowania)
curl http://localhost:3000/api/matches/today \
  -H "Authorization: Bearer TWOJ_TOKEN"

# Historia (wszyscy)
curl http://localhost:3000/api/matches/history

# Aktywacja premium (do testów)
curl -X POST http://localhost:3000/api/auth/activate-premium \
  -H "Authorization: Bearer TWOJ_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"secret":"tajny_klucz_admina","days":30}'

# Ręczne uruchomienie analizy (admin)
curl -X POST http://localhost:3000/api/matches/trigger \
  -H "Content-Type: application/json" \
  -d '{"secret":"tajny_klucz_admina"}'
```

## Deploy na Railway (zalecane — ~$5/msc)

1. Załóż konto: https://railway.app
2. Nowe projekty → "Deploy from GitHub Repo" lub "Empty Project"
3. Dodaj zmienne środowiskowe w Railway Dashboard:
   - ANTHROPIC_API_KEY
   - JWT_SECRET
   - NODE_ENV=production
   - ADMIN_SECRET
4. Railway automatycznie wykryje `npm start` z package.json
5. Dodaj Volume dla trwałego przechowywania bazy SQLite (`/data`)

## Deploy na Fly.io

```bash
fly auth login
fly launch --name winai-server
fly secrets set ANTHROPIC_API_KEY=sk-ant-...
fly secrets set JWT_SECRET=twoj_sekretny_klucz
fly secrets set ADMIN_SECRET=twoj_admin_klucz
fly volumes create winai_data --size 1
fly deploy
```

## Struktura odpowiedzi API

### GET /api/matches/today (darmowy user)
```json
{
  "date": "2025-05-01",
  "isPremium": false,
  "status": "done",
  "matches": [
    {
      "id": "2025-05-01_m1",
      "match": "Real Madrid vs Barcelona",
      "team1": "Real Madrid",
      "team2": "Barcelona",
      "league": "La Liga",
      "sport": "football",
      "kickoffTime": "21:00",
      "analyzed": true,
      "locked": true        ← brak przewidywań!
    }
  ],
  "premiumTeaser": {
    "message": "Wykup Premium...",
    "analyzedCount": 15,
    "highConfCount": 4
  }
}
```

### GET /api/matches/today (premium user)
```json
{
  "isPremium": true,
  "matches": [
    {
      "locked": false,
      "confidence": "wysoka",
      "probs": [{"label":"🏠 Wygrana Real Madrid","value":52,"color":"#22c55e"}, ...],
      "recommendation": "...",
      "topPick": "Wygrana Real Madrid",
      "topPickOdds": "1.85"
    }
  ]
}
```

### GET /api/matches/history (wszyscy)
```json
{
  "page": 1,
  "total": 142,
  "matches": [{ "locked": false, "confidence": "wysoka", ... }]
}
```
