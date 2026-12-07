function whenImageFails(image, onError) {
  const checkFailure = () => {
    if (image.complete && !image.naturalWidth) onError();
  };
  image.addEventListener("error", checkFailure);
  checkFailure();
}

for (const image of document.querySelectorAll(
  "img[data-keyrano-image-fallback]",
)) {
  const alternatives = JSON.parse(image.dataset.keyranoImageAlternatives);
  const recover = () => {
    const next = alternatives.shift();
    if (next) {
      image.src = next;
      return;
    }
    if (image.src === image.dataset.keyranoImageFallback) return;
    image.alt = "";
    image.src = image.dataset.keyranoImageFallback;
    image.parentElement.classList.add("is-fallback");
    image.parentElement.querySelector("small").hidden = false;
  };
  whenImageFails(image, recover);
}

for (const image of document.querySelectorAll(
  "img[data-keyrano-gallery-image]",
)) {
  const item = image.closest("li");
  const gallery = item.parentElement;
  whenImageFails(image, () => {
    item.remove();
    if (gallery.childElementCount === 0) gallery.remove();
  });
}
