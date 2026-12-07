// Konfigurace Firebase projektu.
// Hodnoty najdete ve Firebase konzoli: Project settings → General → Your apps → Web app.
// Tyto údaje nejsou tajné – data chrání pravidla v database.rules.json.
export const firebaseConfig = {
  apiKey: "AIzaSyApyW05H1V8UmdIPQdwo6P_UTVZVav-HLo",
  authDomain: "breakfast-talks-f73ad.firebaseapp.com",
  databaseURL: "https://breakfast-talks-f73ad-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "breakfast-talks-f73ad",
  storageBucket: "breakfast-talks-f73ad.firebasestorage.app",
  messagingSenderId: "522218846433",
  appId: "1:522218846433:web:4309cd1c1311adca291fa0"
};

// Výchozí texty akce (moderátor je může změnit v Nastavení).
export const DEFAULT_EVENT = {
  kicker: "",
  title: "Studentská vědecká konference",
  subtitle: "Otázky pro přednášející",
  open: true
};

// Výchozí sály – lze vytvořit jedním klikem v Nastavení moderátora (kód = část odkazu ?sal=).
export const DEFAULT_ROOMS = [
  { code: "c4", name: "Malý sál C4" },
  { code: "c1", name: "Velký sál C1" }
];

// Minimální odstup mezi dvěma otázkami z jednoho zařízení (musí odpovídat pravidlům databáze).
export const POST_COOLDOWN_MS = 20000;
export const MAX_LEN = 300;
