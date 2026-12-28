# Notes Filantes 🎹

Application web installable (PWA) pour apprendre des morceaux au piano avec des notes qui tombent,
connectée à un piano MIDI (pensée pour le Yamaha Clavinova CLP-825).

## Fonctionnalités (version 0.1)

- Import de fichiers MIDI standards (`.mid`, `.midi`, `.kar`), avec choix des pistes pour chaque main
- **Bibliothèque** enregistrée sur l'appareil (IndexedDB) : import de plusieurs fichiers à la fois,
  recherche, tri, renommage, suppression ; chaque morceau retient ses pistes, son mode, ses mains,
  son tempo, sa boucle et son record de précision
- **Catalogue intégré** d'œuvres du domaine public classées par niveau (Au clair de la lune,
  Frère Jacques, Menuet en sol, Lettre à Élise, Prélude en do de Bach…), ajoutées en un clic ;
  niveau avancé : Bach, Satie, Chopin, Mozart, Beethoven (fichiers du Mutopia Project, voir Crédits)
- **Enregistrement** de votre jeu (notes et pédale forte), réécoute avec les notes qui tombent,
  sur l'appareil ou sur le piano
- **Export `.mid`** de n'importe quel morceau ou enregistrement
- **Partition** synchronisée : grande portée défilante (clés de sol et de fa, armure, mesures, altérations,
  valeurs rythmiques, ligatures, liaisons, silences, levée) au-dessus des notes qui tombent, ou seule ;
  toucher une mesure pour s'y rendre
- **Lecture de notes** : entraînement par niveaux (dans la portée, lignes supplémentaires, altérations),
  en clé de sol, de fa ou les deux ; réponse au piano ou par le nom, révision adaptée aux erreurs
- **Lecture à vue** : courts morceaux inédits générés à chaque fois, 5 niveaux (main droite seule en do majeur
  jusqu'aux deux mains avec accompagnement, tonalités mineures, altérations et 6/8)
- **Métronome** : clics calés sur la mesure du morceau (temps fort marqué, anacrouses, changements de tempo),
  décompte d'une mesure avant de commencer
- **Tempo progressif** : un passage en boucle démarre lentement et accélère à chaque tour sans faute
- **Partitions MusicXML** (.musicxml, .xml, .mxl) : import avec l'orthographe exacte des notes, les portées,
  les doigtés et les nuances écrites
- **Enregistrements audio** (.mp3, .wav, .m4a…) : transcription automatique en notes sur l'appareil, avec le moteur
  libre Basic Pitch de Spotify (chargé depuis jsDelivr à la première utilisation, puis gardé en cache) ; résultat approximatif
- **Revoir son jeu** : après un passage, vos notes rejouées et comparées au modèle (à temps, en avance, en retard,
  fausses, oubliées), tendance rythmique et bouton pour travailler en boucle les mesures les plus ratées
- **Éditeur de notes** : corriger une transcription ou un enregistrement (supprimer, ajouter, déplacer, allonger,
  changer de main, nettoyer les notes parasites), avec détection du tempo, de la mesure et de la tonalité
- **Accompagner une mélodie** : grilles d'accords sur des airs du domaine public ; vous jouez les accords ou la mélodie
- **Improvisation guidée** : accompagnement en boucle (batterie, basse, accords : blues, pop, ballade, funk, jazz),
  touches de la gamme marquées sur le clavier, notes de l'accord en cours entourées
- **Jeu libre** : vos notes montent à l'écran et l'appli nomme les accords joués
- **Envoi vers un autre appareil** : partage Android d'un morceau ou de la sauvegarde ; l'appli installée apparaît
  dans le menu « Partager » d'Android pour recevoir des fichiers
- **Nuances** : évaluation de la force de frappe pendant les morceaux nuancés, et exercice de pianissimo à fortissimo
- **Oreille musicale** : intervalles, accords, mélodies à rejouer au piano (3 niveaux)
- **Accords et gammes** : jouer un accord ou une gamme demandés, avec aide sur le clavier
- **Parcours guidé** : 37 leçons en 6 chapitres qui se débloquent l'une après l'autre
- **Sauvegarde** : export de toutes les données dans un fichier, import par fusion sur un autre appareil
- **Suivi de progression** : temps de pratique par jour, objectif quotidien, série de jours, calendrier
  d'activité, évolution des résultats par morceau, en lecture de notes et en lecture à vue
- Notes qui tombent sur un clavier adapté à l'étendue du morceau (bleu = main droite, orange = main gauche)
- 3 modes : **Écouter**, **Apprendre** (le morceau attend que vous jouiez les bonnes notes), **En rythme**
- Travail main gauche, main droite ou les deux : l'autre main est jouée par l'appli
- Tempo de 20 % à 150 %, barre de progression pour se déplacer dans le morceau
- **Sections** : morceau découpé en passages (automatiquement ou à la main), lancés en boucle d'un geste
- **Boucle A → B** sur un passage difficile, avec compteur de tours et accélération progressive
  optionnelle (+5 % par tour sans faute, jusqu'à 100 %)
- Score : notes justes, fausses, ratées
- **Doigtés** : chiffres sur les notes qui tombent et sur la partition (lus dans les partitions MusicXML,
  écrits pour les airs du catalogue), et mode « Doigtés » pour les ajouter ou les corriger : toucher une note,
  puis 1 à 5 (glisser sur les notes pour avancer dans le morceau)
- **Position des mains** : le bouton « Mains » pose les deux mains sur le clavier et les déplace avec le morceau ; les doigtés
  manquants sont calculés pour tout le morceau (écarts confortables, passages du pouce, touches noires, déplacements),
  en respectant ceux de la partition et vos corrections. Pastille blanche = doigté écrit, sombre = proposé
- **Version simplifiée** : bouton « Simplifier », trois niveaux (accords allégés, mélodie et une basse par temps, mélodie
  sans les notes rapides). Uniquement des notes du morceau, à leur place ; doigtés et record propres à chaque version
- **Mains réparties automatiquement** quand une seule piste contient les deux mains : l'appli cherche le jeu le plus facile
  (écarts, déplacements, notes tenues, accords laissés entiers, basse puis accord). Au choix : ce calcul ou une limite à Do3, par morceau ou par défaut.
  Les passages où le choix est incertain sont signalés, à confirmer ou à inverser un par un dans « Modifier les notes »
- **Pistes** : pour chaque piste, instrument de l'accompagnement (piano, piano électrique, clavecin, orgue,
  cordes, guitare, basse, flûte), volume, et accompagnement caché (entendu mais pas affiché)
- **Nom des notes** en solfège (Do, Ré, Mi) ou en lettres (C, D, E)
- **Apparence** : couleur de chaque main et décor derrière les notes
- **Sons** : grand piano enregistré (ou piano de synthèse, plus léger) pour le son intégré, instrument au choix
  pour les notes jouées sans le piano, et **son du Clavinova** choisi par l'appli (général ou propre à chaque morceau) :
  l'appli mémorise les sons choisis sur le panneau du piano (sélection de banque + programme MIDI) pour les rappeler
- **Correction de partition** : sur la partition en pages, « Corriger » permet de toucher une note pour changer sa hauteur
  (ou la rejouer au piano), sa durée (la suite de la mesure suit), sa main, l'ajouter ou la supprimer ; doigtés conservés
- **Carte des erreurs** : les fausses notes et notes ratées de vos séances, en couleur sur la partition, avec les mesures
  les plus difficiles et une boucle en un geste sur la pire
- **Compte partagé** : la tablette et l'ordinateur connectés au même compte (Supabase) partagent automatiquement
  morceaux, doigtés, records et progression ; les suppressions suivent aussi. « Mot de passe oublié ? » envoie un lien par e-mail
  (l'adresse du site doit être la « Site URL » du projet Supabase). Préparation du projet : `supabase-setup.sql`,
  puis adresse et clé publique dans `js/cloud-config.js`
- **Partitions PDF** : « Importer » accepte aussi les PDF créés par un logiciel (Sibelius, Finale, MuseScore…), convertis en morceau
  MIDI piano (main droite / main gauche, armure, mesure, tempo, liaisons et doigtés), triolets, petites notes, reprises déroulées
  (barres de reprise, 1re et 2e fins, D.C. / D.S. al Fine ou al Coda), directement sur l'appareil. Les scans et photos ne sont pas lus
- **Partition en pages** (pupitre) : la partition en pleine page, sans notes qui tombent ; la page se tourne toute seule
  en suivant la lecture (les lignes jouées laissent la place à la suite), toucher une mesure pour s'y rendre
- **Pédales de commande** : les pédales gauche et du milieu du piano (appui court ou long) lancent la lecture,
  recommencent, tournent les pages… sans réagir quand vous jouez des notes en même temps
- **Grilles d'accords de chansons** : coller les paroles et les accords (accords au-dessus des paroles, ChordPro,
  grilles en mesures ; lettres ou solfège), choisir le tempo, la façon de jouer (plaqués, arpèges, pop, basse)
  et la transposition ; les paroles défilent avec l'accord en cours surligné, et l'appli vérifie l'accord joué
- **Barre du haut réductible** (téléphone en paysage) : seules la lecture et la progression restent visibles
- Entrées : piano MIDI (USB ou Bluetooth), **piano non connecté écouté par le micro**, clavier d'ordinateur, écran tactile.
  Le micro vérifie surtout la présence des notes attendues ; analyse sur l'appareil, rien n'est enregistré
- Son de l'accompagnement : synthé intégré ou directement sur le piano
- Fonctionne hors ligne une fois installée

## Lancer en local (PC)

Double-cliquez sur `lancer.bat`, ou :

```
python -m http.server 8080
```

puis ouvrez <http://localhost:8080> dans **Chrome** ou **Edge**.

Clavier d'ordinateur : la rangée du milieu (Q S D F G H J K en AZERTY) donne les touches blanches,
la rangée du dessus les noires, W / X changent d'octave, Espace lance ou met en pause la lecture.

## Mettre en ligne et installer sur Android

1. Créez un compte gratuit sur <https://app.netlify.com>, puis « Add new site » → « Deploy manually ».
2. Glissez-déposez **le dossier du projet** : vous obtenez une adresse en `https://…netlify.app`.
3. Sur la tablette ou le téléphone, ouvrez cette adresse dans **Chrome** → menu ⋮ → **Installer l'application**.

Pour une mise à jour, déposez à nouveau le dossier sur Netlify (onglet « Deploys »).
Si l'application installée ne se met pas à jour, fermez-la complètement puis rouvrez-la.

## Connecter le Clavinova

- **Câble (recommandé)** : câble USB A → B (port « USB TO HOST » du piano) + adaptateur USB-C OTG.
- **Bluetooth** : fermez complètement l'appli Yamaha (Smart Pianist), puis dans Notes Filantes :
  Réglages → « Connecter en Bluetooth » et choisissez le piano (à refaire à chaque ouverture).
- Utilisez Chrome : Samsung Internet ne prend pas en charge le MIDI.

## Structure

| Fichier | Rôle |
|---|---|
| `index.html`, `css/style.css` | Interface |
| `js/app.js` | Assemble les modules, gère l'interface |
| `js/midi-file.js` | Lecture des fichiers MIDI |
| `js/song.js` | Attribution des mains, morceau de démo |
| `js/hand-split.js` | Répartition automatique entre main gauche et main droite |
| `js/player.js` | Lecture, mode attente, score |
| `js/renderer.js` | Dessin des notes et du clavier |
| `js/synth.js` | Synthé intégré (Web Audio) |
| `js/ble-midi.js` | Piano en Bluetooth MIDI direct (Web Bluetooth) |
| `js/inputs.js` | Piano MIDI et clavier d'ordinateur |
| `js/library.js` | Bibliothèque de morceaux (IndexedDB) |
| `js/catalog.js`, `songs/` | Catalogue de morceaux du domaine public |
| `js/recorder.js`, `js/midi-writer.js` | Enregistrement du jeu et écriture de fichiers MIDI |
| `js/effects.js` | Effets visuels |
| `js/listen.js`, `js/mic.js` | Reconnaissance des notes d'un piano acoustique par le micro |
| `js/simplify.js` | Version simplifiée d'un morceau |
| `js/fingering.js`, `js/hands.js`, `js/hand-pose.js`, `js/hand-gl.js`, `models/` | Calcul des doigtés, posture des mains (cinématique inverse) et rendu 3D (WebGL, dessin simplifié sinon) |
| `js/score.js` | Transformation des notes en partition (orthographe, rythme, mesures) |
| `js/score-view.js`, `js/notation.js` | Dessin de la partition |
| `js/reading.js`, `js/reading-view.js` | Entraînement à la lecture de notes |
| `js/sight.js` | Génération des morceaux de lecture à vue |
| `js/progress.js` | Suivi de progression (temps, séries, résultats) |
| `js/metronome.js` | Pulsations du métronome et tempo progressif |
| `js/backup.js` | Sauvegarde et restauration des données |
| `js/musicxml.js` | Lecture des partitions MusicXML (et archives .mxl) |
| `js/dynamics.js` | Nuances : niveaux, jugement, exercice |
| `js/ear.js` | Oreille musicale |
| `js/theory.js` | Accords et gammes |
| `js/course.js` | Parcours guidé |
| `js/transcribe.js` | Transcription audio → notes (Basic Pitch) |
| `js/tempo.js` | Détection du tempo, de la mesure et de la tonalité |
| `js/compare.js` | Comparaison de votre jeu avec le modèle |
| `js/editor.js` | Éditeur de notes (piano roll) |
| `js/chords.js` | Reconnaissance d'accords et grilles d'accompagnement |
| `js/improv.js` | Improvisation : styles, gammes, accompagnement Web Audio |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installation et hors ligne (PWA) |
| `tests/run-tests.js` | Tests (`node tests/run-tests.js`) |
| `tools/make_icons.py` | Génère les icônes |

## Application Android

Le site est aussi embarqué dans une application Android : voir [MOBILE.md](MOBILE.md).

## Crédits

Modèle 3D des mains (`models/main.glb`) : « generic-hand » de
[WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles), licence MIT (voir `models/LICENCE-main.txt`).

Son de grand piano intégré (dossier `sounds/piano/`) : **Salamander Grand Piano** d'Alexander Holm,
licence [CC BY 3.0](http://creativecommons.org/licenses/by/3.0/), version mp3 du dépôt
[Tonejs/audio](https://github.com/Tonejs/audio/tree/master/salamander) (voir `sounds/piano/LICENCE-Salamander.txt`).

Les morceaux avancés du catalogue (dossier `songs/`) sont des fichiers MIDI du
[Mutopia Project](https://www.mutopiaproject.org), redistribués sans modification :

| Morceau | Saisie | Licence |
|---|---|---|
| Bach, Invention n° 1 BWV 772 ([n° 40](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=40)) | Jeff Covey | CC BY-SA 3.0 |
| Satie, Gymnopédie n° 1 ([n° 37](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=37)) | Evin Robertson | Domaine public |
| Chopin, Prélude op. 28 n° 4 ([n° 468](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=468)) | Magnus Lewis-Smith | Domaine public |
| Mozart, Sonate facile K. 545, 1er mvt ([n° 998](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=998)) | Alejandro Sierra | CC BY-SA 3.0 |
| Beethoven, Sonate « Clair de lune », 1er mvt ([n° 276](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=276)) | Stewart Holmes | CC BY-SA 2.5 |
| Chopin, Nocturne op. 9 n° 2 ([n° 1590](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1590)) | Renato Biolcati Rinaldi | CC BY-SA 3.0 |
| Mozart, Marche turque K. 331 ([n° 108](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=108)) | Rune Zedeler, Chris Sawer | Domaine public |
| Bach, Menuet en la mineur (BWV Anh. 120) ([n° 1612](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1612)) | Allen Garvin | Domaine public |
| Bach, Petit prélude en do majeur (BWV 924) ([n° 978](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=978)) | JD Erickson | CC BY-SA 3.0 |
| Schumann, Mélodie (Album pour la jeunesse, op. 68 n° 1) ([n° 647](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=647)) | Philippe Hézaine | CC BY-SA 2.5 |
| Schumann, Le Cavalier sauvage (op. 68 n° 8) ([n° 655](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=655)) | Philippe Hézaine | CC BY-SA 2.5 |
| Schumann, Le Gai Laboureur (op. 68 n° 10) ([n° 659](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=659)) | Philippe Hézaine | CC BY-SA 2.5 |
| Burgmüller, La Candeur (op. 100 n° 1) ([n° 202](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=202)) | Bas Wassink | Domaine public |
| Burgmüller, L’Arabesque (op. 100 n° 2) ([n° 203](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=203)) | Bas Wassink | Domaine public |
| Burgmüller, Ballade (op. 100 n° 15) ([n° 227](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=227)) | Bas Wassink | Domaine public |
| Tchaïkovski, Prière du matin (Album pour enfants, op. 39 n° 1) ([n° 2032](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=2032)) | Rem Zolotykh | Domaine public |
| Tchaïkovski, Marche des soldats de bois (op. 39 n° 5) ([n° 1806](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1806)) | Anonyme | Domaine public |
| Tchaïkovski, Vieille chanson française (op. 39 n° 16) ([n° 2080](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=2080)) | David McNamara | Domaine public |
| Czerny, Étude mélodique (op. 840 n° 1) ([n° 2146](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=2146)) | Manuela | Domaine public |
| Schumann, Rêverie (Scènes d’enfants, op. 15 n° 7) ([n° 504](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=504)) | Ying-Chun Liu | Domaine public |
| Chopin, Valse « Minute » (op. 64 n° 1) ([n° 483](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=483)) | Magnus Lewis-Smith | Domaine public |
| Chopin, Valse en si mineur (op. 69 n° 2) ([n° 511](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=511)) | Roland Goretzki | Domaine public |
| Chopin, Prélude en do mineur (op. 28 n° 20) ([n° 472](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=472)) | Magnus Lewis-Smith | Domaine public |
| Debussy, Clair de lune (Suite bergamasque) ([n° 1778](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1778)) | Keith OHara | Domaine public |
| Debussy, Première Arabesque ([n° 1777](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1777)) | Keith OHara | Domaine public |
| Satie, Gnossienne n° 1 ([n° 2035](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=2035)) | Knute Snortum | CC BY-SA 4.0 |
| Mendelssohn, Chant du gondolier vénitien (Romance sans paroles, op. 30 n° 6) ([n° 1741](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1741)) | Ryan Prince | Domaine public |
| Grieg, Dans l’antre du roi de la montagne (Peer Gynt) ([n° 1888](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1888)) | Coyau | Domaine public |
| Joplin, The Entertainer ([n° 263](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=263)) | Chris Sawer | Domaine public |
| Joplin, Maple Leaf Rag ([n° 23](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=23)) | Chris Sawer | Domaine public |
