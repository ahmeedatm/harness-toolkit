# harness-toolkit

Boîte à outils de harness engineering, branchable sur **Claude Code, Codex, opencode et omp**.
Elle mesure ce que font tes agents (coût, temps, qualité), l'envoie dans Langfuse, audite le harnais d'un
repo et compare deux harnais sur la même tâche.

Inspirée de [learn-harness-engineering](https://github.com/walkinglabs/learn-harness-engineering).
Node ≥ 22.13, aucune dépendance. La mesure se fait à partir des journaux de session que chaque harnais
écrit déjà : rien à instrumenter.

## Installation

```bash
git clone https://github.com/ahmeedatm/harness-toolkit && cd harness-toolkit
npm link            # met `htk` dans le PATH (facultatif, sinon : node bin/htk.mjs)
```

| Harnais | Commandes (depuis la racine du repo) |
|---|---|
| Claude Code | `claude plugin marketplace add "$PWD"` puis `claude plugin install harness-toolkit@harness-toolkit` |
| Codex | `codex plugin marketplace add "$PWD"` puis `codex plugin add harness-toolkit@harness-toolkit` |
| omp | `omp plugin link "$PWD"` |
| opencode | voir ci-dessous |

opencode : ajouter à `~/.config/opencode/opencode.json`, avec le chemin absolu du repo :

```json
{ "skills": { "paths": ["/chemin/harness-toolkit/skills"] } }
```

```bash
ln -s "$PWD/opencode/harness-toolkit.js" ~/.config/opencode/plugins/
```

## Utilisation

```bash
htk sessions                       # sessions récentes, tous harnais
htk report latest --harness codex  # détail d'une session
htk prices                         # télécharge la grille de prix publique (LiteLLM), pour les estimations
htk audit .                        # audit statique du harnais
htk advise .                       # quoi améliorer, d'après le repo ET les sessions passées
htk init .                         # ajoute les fichiers de harnais manquants, sans rien écraser
```

Dans un agent, les skills `session-eval`, `harness-audit` et `harness-bench` pilotent ces commandes.

`latest` désigne la session la plus récente, tous dossiers confondus : ajouter `--cwd DIR` (dossier exact,
sans ses sous-dossiers) ou donner un identifiant.

## Langfuse

```bash
export LANGFUSE_PUBLIC_KEY=pk-lf-... LANGFUSE_SECRET_KEY=sk-lf-... LANGFUSE_HOST=https://cloud.langfuse.com
htk export latest --scores
htk score latest --name quality.correctness --value 0.8 --comment "tests verts"
```

`--scores` envoie `htk.tool_error_rate`, `htk.repeated_calls` et `htk.verified` (absent sans modification de
fichier, ou si le résultat de la dernière vérification est masqué par un `|` ou un `||`).

Une trace par tour, regroupées par session ; une génération par appel modèle, un span par outil.

Export automatique à la fin de chaque tour : désactivé par défaut. Pour l'activer, dans
`~/.config/harness-toolkit/config.json` :

```json
{ "autoExport": true, "publicKey": "pk-lf-...", "secretKey": "sk-lf-...", "host": "https://...", "captureContent": false }
```

Deux options du même fichier, pour une instance personnelle :

```json
{
  "publicKeyCommand": "security find-generic-password -s langfuse-public -w",
  "secretKeyCommand": "security find-generic-password -s langfuse-secret -w",
  "exclude": { "paths": ["~/work"], "remotes": ["acme-corp"] }
}
```

- `publicKeyCommand` / `secretKeyCommand` : lisent les clés dans un coffre (ici le trousseau macOS), sans copie en clair.
- `exclude` : aucun envoi ni score pour une session lancée sous ces dossiers, ou dans un dépôt dont un remote
  contient un de ces textes. Si la vérification est impossible (dossier disparu), rien ne part. Seul le
  dossier de la session est vérifié, pas les fichiers qu'elle a lus ailleurs.

Une session déjà présente dans Langfuse, envoyée par un autre outil, n'est pas renvoyée (`--force` pour passer outre).

`captureContent: false` (défaut) : ni prompts, ni réponses, ni commandes ne partent, seulement les noms
de modèles et d'outils, les tokens, les coûts, les durées, le chemin du projet et l'identifiant de session.

## Benchmark : prouver qu'un changement de harnais aide

```bash
htk bench bench/tasks/fix-bug --agent claude:haiku --agent codex --variant mon-harnais/ --reps 5 --out results.json
```

- `task.json` : `prompt`, `verify` (commande qui doit réussir), `protected` (fichiers restaurés avant
  vérification, pour que l'agent ne puisse pas affaiblir les tests), `timeoutSec`.
- `repo/` : point de départ. `--variant DIR` : fichiers (AGENTS.md, skills…) copiés par-dessus.
- Les agents tournent avec **permissions auto-approuvées** dans un dossier temporaire, qui n'est **pas un bac
  à sable** : ne lance que des tâches de confiance. Chaque exécution est facturée.

## Lire les chiffres

- **cost** : `harness` = enregistré par le harnais ; `estimate` = tokens × grille de prix ;
  `harness, partial` = minorant ; `unknown` = modèle sans prix (ajoute-le dans
  `~/.config/harness-toolkit/pricing.json` : `{"modele": {"input": 1, "output": 5}}`, en $ par million).
- Claude Code remet son compteur à zéro quand une session est reprise, et compte des appels annexes absents
  du journal : une estimation peut donc différer de sa facture.
- **qualité** : ce sont des signaux (erreurs d'outils, répétitions, éditions non vérifiées), pas un verdict.
  La détection des commandes de vérification et des écritures via le shell est heuristique.

## Limites connues (v0.1)

- Le hook d'export **Codex** n'a pas été testé : Codex ignore les hooks tant que tu ne les as pas approuvés.
- Un tour exporté alors qu'il est encore en cours garde sa première heure de fin.
- `htk export --force` renvoie tout : dans le même projet Langfuse, cela **duplique** les observations.
- Les formats de session ne sont pas documentés et peuvent changer à chaque mise à jour d'un harnais.
