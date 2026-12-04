for (const menu of document.querySelectorAll(".keyrano-product-menu")) {
  document.addEventListener("click", (event) => {
    if (
      menu.open &&
      (!menu.contains(event.target) || event.target.closest("a"))
    ) {
      menu.open = false;
    }
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });
}
