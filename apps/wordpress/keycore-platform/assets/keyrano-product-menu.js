for (const menu of document.querySelectorAll(".keyrano-product-menu")) {
  const panel = menu.querySelector(".keyrano-mega-menu");
  if (!panel) continue;

  const mobile = window.matchMedia("(max-width: 760px)");
  const summary = menu.querySelector("summary");
  const roots = [...panel.querySelectorAll("[data-mega-root]")];
  const categories = [...panel.querySelectorAll("[data-mega-category]")];
  const activeCategory = () => categories.find((category) => !category.hidden);
  const activeRoot = () =>
    roots.find((root) => root.classList.contains("is-selected"));
  const activeBranch = () =>
    activeCategory()?.querySelector("[data-mega-branch].is-selected");

  function chooseBranch(category, id) {
    for (const link of category.querySelectorAll("[data-mega-branch]")) {
      const selected = link.dataset.megaBranch === id;
      link.classList.toggle("is-selected", selected);
      link.setAttribute("aria-expanded", String(selected));
    }
    for (const content of category.querySelectorAll("[data-mega-content]")) {
      content.hidden = content.dataset.megaContent !== id;
    }
  }

  function chooseRoot(id) {
    for (const root of roots) {
      const selected = root.dataset.megaRoot === id;
      root.classList.toggle("is-selected", selected);
      if (!root.hasAttribute("data-mega-leaf"))
        root.setAttribute("aria-expanded", String(selected));
    }
    for (const category of categories) {
      category.hidden = category.dataset.megaCategory !== id;
    }
  }

  for (const category of categories) {
    chooseBranch(
      category,
      category.querySelector('[data-mega-content][data-mega-initial="true"]')
        .dataset.megaContent,
    );
  }
  chooseRoot(
    categories.find((category) => category.dataset.megaInitial === "true")
      ?.dataset.megaCategory,
  );
  panel.classList.add("is-enhanced");

  panel.addEventListener("pointerover", (event) => {
    if (mobile.matches || event.pointerType !== "mouse") return;
    const root = event.target.closest("[data-mega-root]");
    const branch = event.target.closest("[data-mega-branch]");
    if (root) chooseRoot(root.dataset.megaRoot);
    if (branch)
      chooseBranch(
        branch.closest("[data-mega-category]"),
        branch.dataset.megaBranch,
      );
  });

  panel.addEventListener("click", (event) => {
    const back = event.target.closest("[data-mega-back]");
    if (back) {
      panel.dataset.megaLevel = back.dataset.megaBack;
      (back.dataset.megaBack === "root"
        ? activeRoot()
        : activeBranch()
      )?.focus();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
      return;

    const root = event.target.closest("[data-mega-root]:not([data-mega-leaf])");
    const branch = event.target.closest("[data-mega-branch]");
    if (root) {
      event.preventDefault();
      chooseRoot(root.dataset.megaRoot);
      if (mobile.matches) panel.dataset.megaLevel = "sections";
      if (mobile.matches || event.detail === 0) activeBranch()?.focus();
    } else if (branch) {
      event.preventDefault();
      const category = branch.closest("[data-mega-category]");
      chooseBranch(category, branch.dataset.megaBranch);
      if (mobile.matches) panel.dataset.megaLevel = "content";
      if (mobile.matches || event.detail === 0) {
        category
          .querySelector("[data-mega-content]:not([hidden]) a")
          ?.focus({ preventScroll: true });
      }
    } else if (event.target.closest("a")) {
      menu.open = false;
    }
  });

  document.addEventListener("click", (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener("toggle", () => {
    if (!menu.open) panel.dataset.megaLevel = "root";
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    summary.focus();
  });
}
