import { isIos } from "../../native";

// On iPhone the widget also lives on the lock screen, so it has its own name.
export const hubKey = (page: string) => page === "widget" && isIos ? "widgetIos" : page;
