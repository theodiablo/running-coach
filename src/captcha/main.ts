import { serveCaptcha } from "./page";

const container = document.getElementById("widget");
if (container) serveCaptcha(window, import.meta.env.VITE_TURNSTILE_SITE_KEY, container);
