/* 404 can be served at any path: point relative links at the site root (the github.io project path /roc-tattoos-site/, or the domain root). Moved out of 404.html so the page CSP needs no inline-script allowance. */
(function(){var root=location.pathname.indexOf('/roc-tattoos-site/')===0?'/roc-tattoos-site/':'/';document.write('<base href="'+root+'">');})();
