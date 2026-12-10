# Omar Chantiers — application de gestion pour maçon

Application web installable (PWA) qui **fonctionne sans internet**, faite pour le téléphone.

## Fonctions
- **Chantiers** : client, téléphone (appel / WhatsApp en un clic), adresse (carte), dates, statut, montant du marché.
  Pour chaque chantier : montant reçu, **reste à payer**, dépenses, caisse.
- **Devis** : lignes de travaux (suggestions maçonnerie : agglos, dalle, enduit…), remise, total en chiffres et en lettres,
  numérotation automatique (D2026-001…), **impression / PDF**, envoi par **WhatsApp**, duplication.
  Quand un devis est accepté, le chantier peut être créé automatiquement.
- **Paiements** : paiements reçus (espèces, Wave, Orange Money…) et dépenses (matériaux, main-d'œuvre, transport…).
  Chaque paiement reçu génère un **reçu** imprimable ou envoyable par WhatsApp, avec le reste à payer.
- **Ouvriers** : fiche (métier, téléphone, payé à la journée ou à la tâche, tarif), **pointage du jour** par chantier
  (Absent / ½ journée / Journée, « Tous présents » en un clic), tâches à forfait, paie et avances.
  Pour chaque ouvrier : jours travaillés, total gagné, déjà payé, **reste à payer** ; relevé envoyé par WhatsApp.
  Les paies sont comptées comme dépenses « Main-d'œuvre » du chantier.
- **Matériel** : outils/machines (état, emplacement) et matériaux (stock, boutons +/−, **alerte de stock bas**).
- **Réglages** : nom de l'entreprise, téléphone, NINEA, devise, conditions des devis, **sauvegarde / restauration**.

## Mettre l'application en ligne (gratuit)
Une PWA doit être servie en **HTTPS**. Le plus simple :
1. Aller sur https://app.netlify.com/drop
2. Glisser-déposer le dossier `macon` entier.
3. Netlify donne une adresse (ex. `https://omar-chantiers.netlify.app`) : l'envoyer à Omar.

Autres options : GitHub Pages, Cloudflare Pages, Vercel.

## Installer sur le téléphone d'Omar
- **Android (Chrome)** : ouvrir l'adresse → bouton « Installer » sur l'accueil de l'app, ou menu ⋮ → « Installer l'application ».
- **iPhone (Safari)** : ouvrir l'adresse → bouton Partager → « Sur l'écran d'accueil ».

## Important : les données
Les données sont enregistrées **uniquement sur le téléphone** (pas de serveur, rien à payer, rien ne sort du téléphone).
👉 Faire régulièrement **Réglages → Sauvegarder** et s'envoyer le fichier (WhatsApp, e-mail, Drive).
En cas de changement de téléphone : installer l'app puis **Réglages → Restaurer**.
L'application rappelle de faire une sauvegarde si la dernière date de plus de 14 jours.

## Tester sur l'ordinateur
```bash
cd macon
python3 -m http.server 8080
# puis ouvrir http://localhost:8080
```

## Mettre à jour l'application
Après une modification des fichiers, changer le numéro dans `sw.js` (`omar-chantiers-v1` → `v2`)
pour que les téléphones récupèrent la nouvelle version.

## Fichiers
| Fichier | Rôle |
|---|---|
| `index.html` | Structure de la page |
| `styles.css` | Apparence (mobile d'abord, impression des devis/reçus) |
| `app.js` | Toute la logique (écrans, calculs, stockage) |
| `sw.js` | Fonctionnement hors connexion |
| `manifest.webmanifest`, `icons/` | Installation sur l'écran d'accueil |
