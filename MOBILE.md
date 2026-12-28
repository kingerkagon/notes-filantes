# Application mobile

L'appli Android s'appelle **Rainote** (`io.github.kingerkagon.rainote`) ; le site garde le nom Notes Filantes.
`tools/build-mobile.mjs` remplace le nom dans les textes au moment de la construction.

L'appli Android est le même code que le site, embarqué avec [Capacitor](https://capacitorjs.com).

| Élément | Où |
|---|---|
| Code commun au site et à l'appli | `index.html`, `css/`, `js/` |
| Pont web ↔ téléphone | `js/native.js` |
| Piano (USB, Bluetooth), fichiers, écran allumé | `android/app/src/main/java/…/PianoPlugin.java` |
| Préparation du dossier embarqué `www/` | `tools/build-mobile.mjs` |

Différences avec le site : le compte partagé est masqué, et le moteur de transcription est embarqué au lieu d'être téléchargé.

## Construire

Il faut Node 24 (`nvm use 24`), un JDK 21 (`JAVA_HOME`) et le SDK Android (`ANDROID_HOME`).

```powershell
$env:JAVA_HOME = "$env:LOCALAPPDATA\Programs\jdk21"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:Path = "$env:LOCALAPPDATA\nvm\v24.24.0;$env:Path"

npm install
npm run mobile                      # à refaire après chaque modification du site
cd android
.\gradlew.bat installDebug          # installe la version de test sur l'appareil branché en USB
.\gradlew.bat bundleRelease         # fichier pour le Play Store
```

Fichier à envoyer : `android/app/build/outputs/bundle/release/app-release.aab`.

## Signer (une seule fois)

```powershell
& "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -v -keystore "$HOME\notes-filantes.jks" -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

Puis créer `android/keystore.properties` (ignoré par Git), avec des `/` dans le chemin :

```properties
storeFile=C:/Users/VOTRE_NOM/notes-filantes.jks
storePassword=…
keyAlias=upload
keyPassword=…
```

Garder une copie du fichier `.jks` et du mot de passe ailleurs que sur cet ordinateur, et activer la signature par Google Play.

## Publier une mise à jour

Augmenter `versionCode` (et `versionName`) dans `android/app/build.gradle` : Google refuse un numéro déjà utilisé.

## À vérifier sur un vrai piano avant de publier

- [ ] Câble USB : détection, jeu, son renvoyé vers le piano, débranchement puis rebranchement
- [ ] Bluetooth : recherche, connexion, retard ressenti, verrouillage bref du téléphone, piano éteint puis rallumé
- [ ] Bluetooth sur un appareil Android 11 ou antérieur, si possible (autorisation de position)
- [ ] Tablette, dans les deux orientations

## iPhone et iPad

Il faut un Mac avec Xcode (ou un service de compilation dans le nuage) et un compte développeur Apple. Travail restant :

- `npm install @capacitor/ios`, puis `npx cap add ios` ;
- écrire en Swift l'équivalent de `PianoPlugin.java`, avec les mêmes méthodes et événements : CoreMIDI pour le piano,
  `CABTMIDICentralViewController` pour la liste Bluetooth, `isIdleTimerDisabled` pour l'écran ;
- `tools/build-mobile.mjs` et `js/native.js` sont déjà communs.

## Langues

L’appli suit la langue de l’appareil : français, ou anglais pour toutes les autres. Le choix se change dans Réglages > Apparence.

Les textes restent en français dans le code, entourés de `tr(…)` ; leur traduction est dans `js/lang-en.js`. Les tests échouent si un texte n’a pas sa traduction. Un mot vraiment identique dans les deux langues s’ajoute à `tools/i18n-same.txt`. Les messages Android sont dans `values/strings.xml` (anglais) et `values-fr/strings.xml` (français).
