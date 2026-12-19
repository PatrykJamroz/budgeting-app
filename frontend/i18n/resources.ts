// One JSON file per area, per language; keys are `<area>.<key>`, e.g. t("wallet.title").
// en is the source of truth for key types; pl must have the same keys
// (`npm run i18n:check`, plural suffixes aside: pl also has _few/_many).
import enCommon from "./messages/en/common.json";
import enGeneral from "./messages/en/general.json";
import enImport from "./messages/en/import.json";
import enSettings from "./messages/en/settings.json";
import enTransaction from "./messages/en/transaction.json";
import enWallet from "./messages/en/wallet.json";
import plCommon from "./messages/pl/common.json";
import plGeneral from "./messages/pl/general.json";
import plImport from "./messages/pl/import.json";
import plSettings from "./messages/pl/settings.json";
import plTransaction from "./messages/pl/transaction.json";
import plWallet from "./messages/pl/wallet.json";

export const resources = {
  en: {
    translation: {
      common: enCommon,
      general: enGeneral,
      wallet: enWallet,
      transaction: enTransaction,
      import: enImport,
      settings: enSettings,
    },
  },
  pl: {
    translation: {
      common: plCommon,
      general: plGeneral,
      wallet: plWallet,
      transaction: plTransaction,
      import: plImport,
      settings: plSettings,
    },
  },
} as const;

export type Messages = (typeof resources)["en"]["translation"];
