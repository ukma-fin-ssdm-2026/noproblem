import { mountAuthAside } from "../core/auth-shell.js";

mountAuthAside();

const params = new URLSearchParams(location.search);
const rawDocumentId = params.get("document_id");
const rawEmail = params.get("email");
const documentId = /^[1-9]\d{0,15}$/.test(rawDocumentId ?? "")
  ? rawDocumentId
  : null;
const email = rawEmail?.trim().toLowerCase() ?? "";

const registerLink = document.querySelector("#invitation-register");
const loginLink = document.querySelector("#invitation-login");
const details = document.querySelector("#invitation-details");

if (documentId) {
  const next = `document.html?id=${documentId}`;
  const authParams = new URLSearchParams({ next });
  if (email) {
    authParams.set("email", email);
  }
  registerLink?.setAttribute("href", `register.html?${authParams}`);
  loginLink?.setAttribute("href", `login.html?${authParams}`);
  details.textContent = "Перейдіть до реєстрації або входу, щоб відкрити запрошений документ.";
} else {
  details.textContent =
    "Посилання неповне. Зареєструйтесь і відкрийте посилання запрошення ще раз.";
}
