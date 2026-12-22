(function () {
  if (window.__scEmiInit) return;
  window.__scEmiInit = true;

  // Razorpay credit-card EMI plans for this store: min order (₹) and [months, % p.a.].
  // Snapshot of the live Razorpay /v1/methods plans; refresh when banks or rates change.
  var BANKS = [{"code":"ICIC","name":"ICICI Bank","min":1500,"plans":[[3,15.99],[6,15.99],[9,15.99],[12,15.99],[18,15.99],[24,15.99]],"fee":{"fixed":299,"pct":2.99},"short":"ICICI"},{"code":"IDFB","name":"IDFC First Bank","min":1500,"plans":[[3,16.0],[6,16.0],[9,16.0],[12,16.0],[18,16.0],[24,16.0],[36,16.0]],"fee":{"fixed":249,"pct":null},"short":"IDFC"},{"code":"YESB","name":"Yes Bank","min":1500,"plans":[[3,16.0],[6,16.0],[9,16.0],[12,16.0],[18,16.0],[24,16.0]],"fee":{"fixed":299,"pct":null},"short":"YES"},{"code":"AUBL","name":"AU Small Finance Bank","min":2000,"plans":[[3,14.0],[6,14.0],[9,14.0],[12,14.0],[18,14.0],[24,14.0]],"fee":{"fixed":199,"pct":null},"short":"AU"},{"code":"HSBC","name":"HSBC","min":2000,"plans":[[3,15.0],[6,15.0],[9,15.0],[12,15.0],[18,15.0],[24,15.0]],"fee":{"fixed":99,"pct":null},"short":"HSBC"},{"code":"INDB","name":"IndusInd Bank","min":2000,"plans":[[3,17.0],[6,16.0],[9,16.0],[12,16.0],[18,16.0],[24,16.0],[36,16.0]],"fee":{"fixed":249,"pct":null},"short":"IndB"},{"code":"BARB","name":"Bank of Baroda","min":2500,"plans":[[3,16.99],[6,16.99],[9,15.99],[12,15.99],[18,15.99],[24,15.99],[36,15.99]],"fee":{"fixed":249,"pct":null},"short":"BoB"},{"code":"FDRL","name":"Federal Bank","min":2500,"plans":[[3,15.99],[6,15.99],[9,15.99],[12,15.99],[18,15.99],[24,15.99]],"fee":null,"short":"FED"},{"code":"KKBK","name":"Kotak Mahindra Bank","min":2500,"plans":[[3,16.0],[6,16.0],[9,16.0],[12,16.0],[18,16.0],[24,16.0]],"fee":{"fixed":249,"pct":null},"short":"KOTAK"},{"code":"SCBL","name":"Standard Chartered","min":2500,"plans":[[3,11.88],[6,13.0],[9,14.0],[12,14.0]],"fee":{"fixed":0,"pct":1},"short":"SC"},{"code":"onecard","name":"OneCard","min":2500,"plans":[[3,16.0],[6,16.0],[9,16.0],[12,16.0],[18,16.0],[24,16.0]],"fee":null,"short":"ONE"},{"code":"UTIB","name":"Axis Bank","min":3000,"plans":[[3,17.0],[6,17.0],[9,17.0],[12,17.0],[18,17.0],[24,17.0]],"fee":{"fixed":299,"pct":null},"short":"AXIS"},{"code":"AMEX","name":"American Express","min":5000,"plans":[[3,14.0],[6,14.0],[9,14.0],[12,14.0],[18,15.0],[24,15.0]],"fee":{"fixed":199,"pct":null},"short":"AMEX"},{"code":"RATN","name":"RBL Bank","min":20000,"plans":[[3,13.0],[6,14.0],[9,17.0],[12,15.0],[18,15.0],[24,17.0]],"fee":{"fixed":150,"pct":1.5},"short":"RBL"}];

  var cfg = window.acmeEmiConfig || {};
  var variants = Array.isArray(cfg.variants) ? cfg.variants : [];

  function emi(P, rate, n) {
    var r = rate / 1200;
    return (P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  }
  function rs(n) {
    return "₹" + Math.ceil(n).toLocaleString("en-IN");
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function options(P) {
    return BANKS.filter(function (b) { return P >= b.min; })
      .map(function (b) {
        var rows = b.plans.map(function (p) {
          var m = emi(P, p[1], p[0]);
          return { months: p[0], rate: p[1], monthly: m, total: m * p[0] };
        });
        var low = rows.reduce(function (a, c) { return c.monthly < a.monthly ? c : a; });
        return { bank: b, rows: rows, low: low };
      })
      .sort(function (a, b) { return a.low.monthly - b.low.monthly; });
  }

  function productForm() {
    return (
      document.querySelector('product-form form[action*="/cart/add"]') ||
      document.querySelector('form[id^="product-form-"][action*="/cart/add"]') ||
      document.querySelector('main form[action*="/cart/add"]:not(.installment)') ||
      document.querySelector('form[action*="/cart/add"]')
    );
  }

  function currentVariantId() {
    var form = productForm();
    var input = form && form.querySelector('[name="id"]');
    return String((input && input.value) || cfg.variantId || "");
  }

  function currentVariant() {
    var vid = currentVariantId();
    for (var i = 0; i < variants.length; i++) {
      if (String(variants[i].id) === vid) return variants[i];
    }
    return variants[0] || null;
  }

  function currentQuantity() {
    var form = productForm();
    // form.id is shadowed by the <input name="id"> inside product forms; read the attribute.
    var formId = form && form.getAttribute("id");
    var input =
      (formId && document.querySelector('[name="quantity"][form="' + formId + '"]')) ||
      (form && form.querySelector('[name="quantity"]'));
    return Math.max(1, Number(input && input.value) || 1);
  }

  function anchor() {
    var form = productForm();
    var scope = (form && form.closest('[id^="MainProduct-"], .product__info-container, section, main')) || document;
    var price = scope.querySelector('[id^="price-"]') || document.querySelector('[id^="price-template"]');
    if (price) {
      var next = price.nextElementSibling;
      if (next && /product__tax/.test(next.className)) return { node: next, where: "after" };
      return { node: price, where: "after" };
    }
    var buttons = document.querySelector("product-form") || form;
    return buttons ? { node: buttons, where: "before" } : null;
  }

  var el = null;
  var P = 0;

  function build() {
    el = document.createElement("div");
    el.className = "sc-emi";
    el.hidden = true;
    el.innerHTML =
      '<span class="sc-emi__tag">NEW</span>' +
      '<div class="sc-emi__card" role="button" tabindex="0" aria-haspopup="dialog">' +
      "<div>" +
      '<div class="sc-emi__line1">or <span class="sc-emi__amt"></span> /month <span class="sc-emi__months"></span></div>' +
      '<div class="sc-emi__line2"><b>EMI on Credit Cards</b> · <span class="sc-emi__banks"></span><span class="sc-emi__link">View plans</span></div>' +
      "</div>" +
      '<button type="button" class="sc-emi__btn">Buy on EMI</button>' +
      "</div>";
    el.querySelector(".sc-emi__card").addEventListener("click", function (e) {
      if (e.target.closest(".sc-emi__btn")) return;
      openSheet();
    });
    el.querySelector(".sc-emi__card").addEventListener("keydown", function (e) {
      if ((e.key === "Enter" || e.key === " ") && !e.target.closest(".sc-emi__btn")) {
        e.preventDefault();
        openSheet();
      }
    });
    el.querySelector(".sc-emi__btn").addEventListener("click", function (e) {
      e.preventDefault();
      buyOnEmi(e.currentTarget);
    });
  }

  function place() {
    var a = anchor();
    if (!a) return false;
    if (a.where === "after") a.node.insertAdjacentElement("afterend", el);
    else a.node.insertAdjacentElement("beforebegin", el);
    return true;
  }

  function render() {
    var v = currentVariant();
    P = v ? Number(v.price) / 100 : Number(cfg.price || 0) / 100;
    var opts = options(P);
    if (!opts.length || (v && v.available === false)) {
      el.hidden = true;
      return;
    }
    var best = opts[0].low;
    el.hidden = false;
    el.querySelector(".sc-emi__amt").textContent = rs(best.monthly);
    el.querySelector(".sc-emi__months").textContent = "(" + best.months + " months)";
    el.querySelector(".sc-emi__banks").textContent = opts.length + (opts.length === 1 ? " bank" : " banks");
  }

  function openSheet() {
    var opts = options(P);
    if (!opts.length) return;
    var ov = document.createElement("div");
    ov.className = "sc-emi-ov";
    var html =
      '<div class="sc-emi-sheet" role="dialog" aria-modal="true" aria-label="EMI plans">' +
      '<div class="sc-emi-sheet__head"><div class="sc-emi-sheet__title">EMI on credit cards</div>' +
      '<button type="button" class="sc-emi-sheet__x" aria-label="Close">✕</button></div>' +
      '<div class="sc-emi-sheet__sub">For ' + rs(P) + " · " + opts.length + (opts.length === 1 ? " bank" : " banks") + " · choose your plan at checkout</div>";
    opts.forEach(function (o, i) {
      html +=
        '<div class="sc-emi-bank"><div class="sc-emi-bank__row" data-i="' + i + '">' +
        '<div class="sc-emi-bank__logo">' + esc(o.bank.short || o.bank.name.slice(0, 4)) + "</div>" +
        '<div><div class="sc-emi-bank__from">From ' + rs(o.low.monthly) + "/month</div>" +
        '<div class="sc-emi-bank__name">' + esc(o.bank.name) + " credit card</div></div>" +
        '<div class="sc-emi-bank__toggle">Show plans ▾</div></div>' +
        '<table class="sc-emi-table" hidden><thead><tr><th>EMI</th><th>Months</th><th>Interest</th><th>Total</th></tr></thead><tbody>' +
        o.rows.map(function (r) {
          return "<tr><td>" + rs(r.monthly) + "</td><td>" + r.months + "</td><td>" + r.rate + "% p.a.</td><td>" + rs(r.total) + "</td></tr>";
        }).join("") +
        "</tbody></table></div>";
    });
    html +=
      '<div class="sc-emi-sheet__foot">Credit card EMI via Razorpay. Your bank may add a processing fee and GST on interest.</div>' +
      '<button type="button" class="sc-emi-sheet__cta">Buy on EMI</button></div>';
    ov.innerHTML = html;
    document.body.appendChild(ov);
    var prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    var close = function () {
      ov.remove();
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKey);
    };
    var onKey = function (e) {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    ov.querySelector(".sc-emi-sheet__x").focus();
    ov.addEventListener("click", function (e) {
      if (e.target === ov || e.target.closest(".sc-emi-sheet__x")) return close();
      var row = e.target.closest(".sc-emi-bank__row");
      if (row) {
        var table = row.nextElementSibling;
        table.hidden = !table.hidden;
        row.querySelector(".sc-emi-bank__toggle").textContent = table.hidden ? "Show plans ▾" : "Hide plans ▴";
      }
      if (e.target.closest(".sc-emi-sheet__cta")) {
        close();
        buyOnEmi(el.querySelector(".sc-emi__btn"));
      }
    });
  }

  function buyOnEmi(btn) {
    if (btn && btn.disabled) return;
    var payload = {
      variantId: currentVariantId(),
      quantity: currentQuantity(),
      paymentMethod: "emi",
    };
    if (!payload.variantId) return;
    if (btn) btn.disabled = true;
    var done = function () {
      if (btn) setTimeout(function () { btn.disabled = false; }, 1500);
    };
    // Opens the Acme checkout popup with EMI already selected.
    if (window.AcmeCheckout && typeof window.AcmeCheckout.buyNow === "function") {
      Promise.resolve(window.AcmeCheckout.buyNow(payload)).then(done, done);
      return;
    }
    fetch("/cart/add.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ items: [{ id: Number(payload.variantId), quantity: payload.quantity }] }),
    }).then(function () { window.location.href = "/cart"; }, done);
  }

  function loadVariants() {
    if (variants.length) return Promise.resolve();
    var path = window.location.pathname.replace(/\/$/, "");
    if (!/\/products\//.test(path)) return Promise.resolve();
    return fetch(path + ".js", { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (p) {
        if (p && Array.isArray(p.variants)) {
          variants = p.variants.map(function (v) {
            return { id: v.id, price: v.price, available: v.available };
          });
        }
      })
      .catch(function () {});
  }

  function start() {
    loadVariants().then(function () {
      if (!variants.length && !cfg.price) return;
      build();
      if (!place()) return;
      render();
      var last = currentVariantId();
      document.addEventListener("change", function () {
        setTimeout(function () {
          last = currentVariantId();
          render();
        }, 50);
      });
      setInterval(function () {
        if (!document.body.contains(el)) place();
        var now = currentVariantId();
        if (now !== last) {
          last = now;
          render();
        }
      }, 500);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
