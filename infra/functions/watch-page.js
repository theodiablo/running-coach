// CloudFront Function (cloudfront-js-2.0). Viewer request on /watch/* and /get,
// viewer response on /c/* (below), all in site.tf. The /watch/* request branch: Serves every run link the one static
// watch.html (link-preview tags for chat apps, which never run JavaScript) from
// the edge cache. The browser keeps its /watch/<token> URL, which is what the
// app routes on. Without a watch.html in the bucket the SPA fallback serves
// index.html, so a deploy-order gap degrades to the homepage preview.
// Also on /get: drops cookies, which the QR redirect's origin (supabase.co) must
// never receive from this domain (docs/store-redirect.md).
// Supabase serves a function's text/html as text/plain on supabase.co: restore
// it on /c/ pages, marked x-rc-html by the origin, and drop the marker
// (docs/share-link.md).
function fixCardResponse(event) {
  var response = event.response;
  var headers = response.headers;
  if (event.request.uri.indexOf("/c/") === 0 && headers["x-rc-html"]) {
    headers["content-type"] = { value: "text/html; charset=utf-8" };
    delete headers["x-rc-html"];
  }
  return response;
}

function handler(event) {
  if (event.context && event.context.eventType === "viewer-response") return fixCardResponse(event);
  var request = event.request;
  if (request.uri.indexOf("/watch/") === 0) request.uri = "/watch.html";
  if (request.uri === "/get") {
    for (var name in request.cookies) delete request.cookies[name];
  }
  return request;
}
