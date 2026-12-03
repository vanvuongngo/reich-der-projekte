/** Profile der Berater im Ratssaal: wer sie sind und worauf sie achten. */
import { MAX_FRONTS, STALE_DAYS } from './game';

export interface Profile {
  name: string;
  role: string;
  /** Ein Satz, mit dem sich der Berater vorstellt. */
  quote: string;
  /** Kurzbiografie in Absätzen. */
  bio: string[];
  /** Woran der Berater seinen Rat festmacht (die Spielregel dahinter). */
  watches: string;
}

export const PROFILES: Record<string, Profile> = {
  fokus: {
    name: 'Kanzlerin Vera',
    role: 'Fokus',
    quote: 'Ein Reich, das überall kämpft, gewinnt nirgends.',
    bio: [
      'Vera ist die jüngste Kanzlerin, die das Reich je hatte, und die strengste. Sie kam als Schreiberin an den Hof und fiel auf, weil sie jeden Morgen dieselbe Frage stellte: „Woran arbeiten wir heute wirklich?“',
      'Sie hält wenig von großen Plänen und viel von wenigen, die fertig werden. Wer ihr eine neue Front vorschlägt, muss erklären, welche andere dafür ruht.',
    ],
    watches: `Wie viele Städte gleichzeitig aktiv sind. Mehr als ${MAX_FRONTS} Fronten zerstreuen die Kräfte; dann rät sie, die schwächste zu pausieren.`,
  },
  momentum: {
    name: 'Marschall Odo',
    role: 'Momentum',
    quote: 'Eine Stadt, die schläft, verliert man nicht in der Schlacht, sondern im Alltag.',
    bio: [
      'Odo hat mehr Feldzüge erlebt als jeder andere im Rat. Er weiß, dass Projekte selten an einem großen Fehler scheitern, sondern daran, dass niemand mehr hingeht.',
      'Er zählt die Tage seit dem letzten Fortschritt und schickt Rauchzeichen, bevor aus Ruhe Vergessen wird.',
    ],
    watches: `Aktive Städte ohne Fortschritt. Nach ${STALE_DAYS} Tagen raucht die Stadt auf der Karte, und Odo nennt die am längsten vernachlässigte.`,
  },
  ziel: {
    name: 'Gelehrte Ilka',
    role: 'Nächster Sieg',
    quote: 'Der nächste Schritt ist immer kleiner, als er aussieht.',
    bio: [
      'Ilka leitet die Bibliothek des Reichs und hat für jedes Problem ein Buch, meistens zwei. Sie ist scharfsinnig, schlagfertig und hat eine Schwäche für gut geführte Listen.',
      'Statt über das große Ganze zu grübeln, zeigt sie auf den einen Meilenstein, der als Nächstes fällt, und darauf, wie nah der Sieg schon ist.',
    ],
    watches:
      'Die aktive oder pausierte Stadt mit dem höchsten Fortschritt und ihren nächsten offenen Meilenstein.',
  },
  bilanz: {
    name: 'Schatzmeister Ben',
    role: 'Wochenbilanz',
    quote: 'Gewicht lügt nicht, Zahlen auch nicht.',
    bio: [
      'Ben stemmt seit vierzig Jahren jeden Morgen Eisen und führt seit dreißig die Bücher des Reichs. Beides tut er mit derselben Ruhe: Wiederholung, Woche für Woche.',
      'Er glaubt nicht an Motivation, sondern an Regelmäßigkeit. Ein Meilenstein pro Woche ist ihm lieber als fünf in einer und dann keiner.',
    ],
    watches:
      'Erledigte Meilensteine der letzten 7 Tage im Vergleich zur Woche davor: wächst die Schatzkammer, bleibt sie stabil oder ist die Kasse leer?',
  },
  ideen: {
    name: 'Späherin Mina',
    role: 'Ideen im Nebel',
    quote: 'Notiert ist nicht vergessen. Gegründet ist nicht erledigt.',
    bio: [
      'Mina streift durch den Nebel am Rand der Karte und bringt von jeder Reise neue Ideen mit. Sie liebt sie alle, aber sie gründet keine Stadt, nur weil der Ort hübsch ist.',
      'Sie meldet sich nur, wenn Ideen warten, und sagt ehrlich, ob gerade Platz für eine neue Stadt ist.',
    ],
    watches: `Projekte mit Status „Idee“. Sind schon ${MAX_FRONTS} Fronten aktiv, rät sie zum Notieren statt zum Gründen.`,
  },
};
