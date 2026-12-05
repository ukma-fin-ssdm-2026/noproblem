export function mountAuthAside(prefix = "") {
  const layout = document.querySelector(".auth-layout");
  if (!layout) {
    return;
  }
  if (layout.querySelector(":scope > .auth-aside")) {
    return;
  }

  const aside = document.createElement("aside");
  aside.className = "auth-aside";

  const brand = document.createElement("a");
  brand.className = "auth-brand";
  brand.href = `${prefix}login.html`;
  brand.setAttribute("aria-label", "NoteLy — сторінка входу");

  const brandMark = document.createElement("span");
  brandMark.className = "auth-brand__mark";
  brandMark.setAttribute("aria-hidden", "true");
  brandMark.textContent = "N";
  const brandName = document.createElement("span");
  brandName.textContent = "NoteLy";
  brand.append(brandMark, brandName);

  const message = document.createElement("div");
  message.className = "auth-aside__message";
  const accent = document.createElement("span");
  accent.className = "auth-aside__accent";
  accent.setAttribute("aria-hidden", "true");
  const title = document.createElement("h1");
  title.className = "auth-aside__title";
  title.append(
    document.createTextNode("Думки мають простір."),
    document.createElement("br"),
    document.createTextNode("Дії мають чіткий ритм."),
  );
  const description = document.createElement("p");
  description.className = "auth-aside__description";
  description.textContent =
    "Особисті нотатки, спільні документи й календар — в одному просторі.";
  message.append(accent, title, description);

  const footer = document.createElement("p");
  footer.className = "auth-aside__footer";
  footer.textContent = "NoteLy · Простір для важливого";
  aside.append(brand, message, footer);

  const main = layout.querySelector(":scope > .auth-main");
  layout.insertBefore(aside, main);
}

// p.s. File was created with Copilot assistance and reviewed by Olha Bidochka