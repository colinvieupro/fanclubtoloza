# Fan Club Toloza — version de travail

Ce dépôt contient le site statique Fan Club Toloza pour Cloudflare Workers Static Assets.

## Structure
- `public/index.html` : accueil et rubriques Actualités / Match Center / Le Regard Toloza.
- `public/matchs.html` : calendrier avec sélecteur N−1 / N / N+1.
- `public/article.html` : fiche article interne, avec attribution et lien vers la source.
- `public/assets/` : logos, photos et croix occitane SVG.
- `veille-worker/worker.js` : moteur de collecte d'actualités (déploiement séparé).
- `wrangler.jsonc` : configuration du Worker principal.

## Avant publication
Le front-end appelle le service de veille `https://fanclubtoloza-veille.colin-vieu-pro.workers.dev/api` pour les actualités et les matchs. Vérifier que les routes `/api/actualites`, `/api/matches` et `/api/match-summary` existent et renvoient les champs attendus. Le calendrier et les événements live ne doivent jamais être simulés : en cas d'indisponibilité, l'interface l'indique.

Les pages sont une version de travail à valider visuellement et fonctionnellement avant le déploiement sur le Worker de production.
