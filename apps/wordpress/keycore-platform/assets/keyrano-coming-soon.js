{
  const countdown = document.querySelector("[data-target]");
  const target = Date.parse(countdown?.dataset.target ?? "");
  const fields = countdown?.querySelectorAll("[data-countdown-value]");
  if (Number.isFinite(target) && fields?.length === 4) {
    const update = () => {
      const remaining = Math.max(0, Math.ceil((target - Date.now()) / 1000));
      const values = [
        Math.floor(remaining / 86400),
        Math.floor(remaining / 3600) % 24,
        Math.floor(remaining / 60) % 60,
        remaining % 60,
      ];
      fields.forEach((value, index) => {
        value.textContent = String(values[index]).padStart(2, "0");
      });
      if (remaining > 0) return true;
      document
        .querySelector("[data-countdown-message]")
        ?.setAttribute("hidden", "");
      document
        .querySelector("[data-countdown-expired]")
        ?.removeAttribute("hidden");
      return false;
    };
    if (update()) {
      const timer = setInterval(() => {
        if (!update()) clearInterval(timer);
      }, 1000);
    }
  }
}
