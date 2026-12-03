(function () {
  function renderSharedFooter(markup) {
    const documentFragment = new DOMParser().parseFromString(markup, 'text/html');
    const sharedFooter = documentFragment.querySelector('footer.footer');
    if (!sharedFooter) {
      throw new Error('Shared footer component has no footer element');
    }

    const currentFooter = document.querySelector('footer.footer');
    if (currentFooter) {
      currentFooter.replaceWith(sharedFooter);
    } else {
      document.body.appendChild(sharedFooter);
    }
  }

  fetch('/assets/components/footer.html').then(function (response) {
    if (!response.ok) {
      throw new Error('Shared footer request failed with HTTP ' + response.status);
    }
    return response.text();
  }).then(renderSharedFooter).catch(function (error) {
    console.error('Unable to load the shared EconomicLab footer', error);
  });
})();
