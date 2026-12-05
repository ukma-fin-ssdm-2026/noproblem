import { ApiError } from "../api/client.js";

export function countLabel(count) {
  return new Intl.NumberFormat("uk-UA").format(count);
}

export function errorMessage(error, fallback) {
  return error instanceof ApiError ? error.message : fallback;
}

export function setLoading(element, isLoading) {
  element.hidden = !isLoading;
  element.setAttribute("aria-busy", String(isLoading));
}

export function showPageError(elements, message) {
  elements.errorMessage.textContent = message;
  elements.error.hidden = false;
}

export function hidePageError(elements) {
  elements.error.hidden = true;
  elements.errorMessage.textContent = "";
}

export function bindDialogClosures(root = document) {
  root.querySelectorAll("[data-dialog-close]").forEach((button) => {
    button.addEventListener("click", () => {
      root.getElementById(button.dataset.dialogClose).close();
    });
  });
}

// p.s. File was created with Copilot assistance and reviewed by Olha Bidochka
