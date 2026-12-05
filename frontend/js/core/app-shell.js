import { logout } from "../api/auth.js";
import { ApiError } from "../api/client.js";

export function mountAppSidebar(activePage) {
  const shell = document.querySelector(".app-shell");
  if (!shell || shell.querySelector(":scope > .app-sidebar")) {
    return;
  }
  const main = shell.querySelector(":scope > .app-main");
  if (!main) {
    return;
  }

  const aside = document.createElement("aside");
  aside.className = "app-sidebar";
  const brand = document.createElement("a");
  brand.className = "app-brand";
  brand.href = "workspace.html";
  brand.setAttribute("aria-label", "NoteLy — документи");
  const mark = document.createElement("span");
  mark.className = "app-brand__mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "N";
  const name = document.createElement("span");
  name.textContent = "NoteLy";
  brand.append(mark, name);

  const nav = document.createElement("nav");
  nav.className = "app-nav";
  nav.setAttribute("aria-label", "Основна навігація");
  const items = [
    ["documents", "workspace.html", "icon-files.svg", "Документи"],
    ["calendar", "calendar.html", "icon-calendar.svg", "Календар"],
    ["trash", "trash.html", "icon-trash.svg", "Кошик"],
  ];
  for (const [page, href, icon, label] of items) {
    const link = document.createElement("a");
    link.className = "app-nav__link";
    link.href = href;
    if (page === activePage) {
      link.classList.add("app-nav__link--active");
      link.setAttribute("aria-current", "page");
    }
    const image = document.createElement("img");
    image.src = `assets/${icon}`;
    image.width = 18;
    image.height = 18;
    image.alt = "";
    const text = document.createElement("span");
    text.textContent = label;
    link.append(image, text);
    nav.append(link);
  }
  aside.append(brand, nav);
  shell.insertBefore(aside, main);
}

export function mountAppProfile() {
  const slot = document.querySelector("#app-profile-slot");
  if (!slot) {
    return;
  }
  slot.replaceChildren();

  const profile = document.createElement("div");
  profile.className = "app-profile";
  const avatar = document.createElement("span");
  avatar.className = "avatar";
  avatar.id = "profile-avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = "N";
  const details = document.createElement("span");
  details.className = "app-profile__details";
  const profileName = document.createElement("span");
  profileName.className = "app-profile__name";
  profileName.id = "profile-name";
  profileName.textContent = "Завантаження…";
  const profileEmail = document.createElement("span");
  profileEmail.className = "app-profile__email";
  profileEmail.id = "profile-email";
  details.append(profileName, profileEmail);
  profile.append(avatar, details);

  const logoutButton = document.createElement("button");
  logoutButton.className =
    "button button--quiet app-topbar__logout";
  logoutButton.id = "logout";
  logoutButton.type = "button";
  logoutButton.textContent = "Вийти";
  slot.append(profile, logoutButton);
}

/**
 * Renders the authenticated user's real name and email in the shared shell.
 * @param {{name: string, email: string}} user
 */
export function setProfile(user) {
  document.querySelector("#profile-name").textContent = user.name;
  document.querySelector("#profile-email").textContent = user.email;
  document.querySelector("#profile-avatar").textContent = initials(user.name);
}

/**
 * Wires the sign-out control.
 * @param {(message: string) => void} showError
 */
export function setupLogout(showError) {
  document.querySelector("#logout").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await logout();
      location.replace("login.html");
    } catch (error) {
      button.disabled = false;
      showError(
        error instanceof ApiError
          ? error.message
          : "Не вдалося вийти. Спробуйте ще раз.",
      );
    }
  });
}

/**
 * Displays one temporary toast message without inserting HTML.
 * @param {string} message
 * @param {boolean} [isError]
 */
export function showToast(message, isError = false) {
  const region = document.querySelector("#toast-region");
  const toast = document.createElement("p");
  toast.className = isError
    ? "toast-message toast-message--error"
    : "toast-message";
  toast.textContent = message;
  region.replaceChildren(toast);
  window.setTimeout(() => {
    if (toast.parentElement === region) {
      region.replaceChildren();
    }
  }, 4500);
}

function initials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toLocaleUpperCase("uk-UA");
}


/*p.s. File was created by Copilot and reviewed by Olha Bidochka*/