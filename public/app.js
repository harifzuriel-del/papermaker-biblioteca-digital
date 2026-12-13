const $ = (s) => document.querySelector(s);

const state = {
  books: [],
  privateBooks: [],
  privateProgress: {},
  user: null,
  authMode: "login",
  currentBook: null, 
  content: null,
  chapter: 0,
  fontSize: 19,
  progress: {},
  saveTimer: null,
  utterance: null,
  isRestoringProgress: false,
  translatedChapter: null,
  showingTranslation: false,
  translationRequestId: 0,
  readerPages: [],
  readerPage: 0
};

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });

  let data = {};
  try {
    data = await response.json();
  } catch {}

  if (!response.ok) {
    throw new Error(data.error || data.message || `Error ${response.status}`);
  }

  return data;
}

function toast(message) {
  const el = $("#toast");
  if (!el) return;

  el.textContent = message;
  el.classList.add("show");

  clearTimeout(toast.timer);

  toast.timer = setTimeout(() => {
    el.classList.remove("show");
  }, 3000);
}

function cover(book) {
  return `<div class="cover" style="background:${esc(book.cover_color || "#e9e4d8")}">
    <div class="cover-mark">
      <span>PM / ${esc((book.category || "").toUpperCase())}</span>
      <b>${esc(book.title)}</b>
      <small>PAPERMAKER · BIBLIOTECA</small>
    </div>
  </div>`;
}

/* ========================================
   CATÁLOGO PÚBLICO
======================================== */

function renderBooks() {
  const query = $("#searchInput").value.trim().toLocaleLowerCase("es-MX");
  const category = $("#categorySelect").value;

  const books = state.books.filter(b =>
    (!query || `${b.title} ${b.author} ${b.description || ""} ${b.category || ""}`
      .toLocaleLowerCase("es-MX").includes(query)) &&
    (category === "Todas" || b.category === category)
  );

  $("#catalogCount").textContent =
    `${books.length} ${books.length === 1 ? "libro" : "libros"}`;

  $("#bookGrid").innerHTML = books.length
    ? books.map(b => `
      <article class="book-card">
        ${cover(b)}
        <div class="card-body">
          <span class="category-pill">${esc(b.category)}</span>
          <h3>${esc(b.title)}</h3>
          <p class="author">por ${esc(b.author)}</p>
          <p class="description">${esc(b.description || "")}</p>
          <div class="card-footer">
            <span class="card-type">Lectura digital</span>
            <button class="read-button" data-read="${esc(b.id)}">
              Leer ahora →
            </button>
          </div>
        </div>
      </article>
    `).join("")
    : `<div class="empty-state">
        No encontramos libros con esa búsqueda. Prueba con otra palabra.
      </div>`;
}

async function loadBooks() {
  try {
    const data = await api("/api/books");

    state.books = data.books || [];

    const cats = [...new Set(
      state.books.map(b => b.category).filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, "es"));

    $("#categorySelect").innerHTML =
      `<option>Todas</option>` +
      cats.map(c => `<option>${esc(c)}</option>`).join("");

    renderBooks();
  } catch (error) {
    $("#catalogCount").textContent = "No se pudo cargar";

    $("#bookGrid").innerHTML = `
      <div class="empty-state">
        No pudimos conectar con la biblioteca.
        Comprueba que la API y la base D1 estén configuradas.
        <br><br>
        <small>${esc(error.message)}</small>
      </div>`;
  }
}

/* ========================================
   BIBLIOTECA PRIVADA
======================================== */

async function loadPrivateBooks() {
  const section = $("#mis-libros");
  const grid = $("#privateBookGrid");

  if (!section || !grid) return;

  if (!state.user) {
    section.classList.add("hidden");
    state.privateBooks = [];
    state.privateProgress = {};
    grid.innerHTML = "";
    return;
  }

  section.classList.remove("hidden");
  grid.innerHTML = '<div class="loading">Cargando tus libros…</div>';

  try {
    const data = await api("/api/private-books");

    state.privateBooks = data.books || [];
    renderPrivateBooks();
  } catch (error) {
    grid.innerHTML = `
      <div class="empty-state">
        No se pudieron cargar tus libros privados.
        <br><br>${esc(error.message)}
      </div>`;
  }
}

function renderPrivateBooks() {
  const grid = $("#privateBookGrid");

  if (!grid) return;
  if (!state.user) {
    grid.innerHTML = "";
    return;
  }

  if (!state.privateBooks.length) {
    grid.innerHTML = `
      <div class="empty-state">
        Todavía no tienes libros privados.
        <br><br>
        Importa tu primer archivo TXT o PDF para comenzar.
      </div>`;
    return;
  }

  grid.innerHTML = state.privateBooks.map(book => `
    <article class="book-card">
      <div class="cover">
        <div class="cover-mark">
          <span>PAPERMAKER · PRIVADO</span>
          <b>${esc(book.title)}</b>
          <small>${esc(book.author)}</small>
        </div>
      </div>

      <div class="card-body">
        <span class="category-pill">Mi biblioteca</span>
        <h3>${esc(book.title)}</h3>
        <p class="author">por ${esc(book.author)}</p>

        <div class="card-footer">
          <button class="read-button"
            data-private-read="${esc(book.id)}">
            Leer ahora →
          </button>

          <button class="button button-outline"
            data-private-delete="${esc(book.id)}"
            aria-label="Eliminar ${esc(book.title)}">
            Eliminar
          </button>
        </div>
      </div>
    </article>
  `).join("");
}

/* ========================================
   SEPARAR TEXTO EN CAPÍTULOS
======================================== */

function splitTextIntoChapters(text) {
  const normalized = String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();

  if (!normalized) {
    throw new Error("El archivo no contiene texto legible.");
  }

  const lines = normalized.split("\n");
  const chapters = [];

  let currentTitle = "Texto inicial";
  let paragraphs = [];
  let inContents = false;

  // Reconocer capítulos y secciones numeradas.
  // Se excluyen deliberadamente "libro" y "book":
  // pueden aparecer al inicio de párrafos normales.
  const numberedHeading =
  /^\s*(?:(?:cap[ií]tulo|chapter)\s+(?:n[úu]mero\s+|no\.?\s*)?(?:\d+|[ivxlcdm]+)|(?:parte|part|secci[oó]n|section)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez))(?:\s*[:.\-–—]\s*|\s+.*)?\s*$/i;
  // Secciones editoriales.
  const namedHeading =
    /^\s*(pr[oó]logo|prefacio|introducci[oó]n|ep[ií]logo|conclusi[oó]n|agradecimientos|bibliograf[ií]a|ap[eé]ndice|dedicatoria|foreword|preface|introduction|epilogue|afterword|acknowledgments|acknowledgements|bibliography|appendix|dedication)\s*[:.]?\s*$/i;

  // Encabezados de índices.
  const contentsHeader =
    /^\s*(?:índice|indice|tabla de contenido|contenido|contents|table of contents)\s*:?\s*$/i;

  // Líneas típicas de índices con puntos o número de página.
  const contentsEntry =
    /(?:\.{2,}|…+|\s{2,}\d+\s*$)/;

  // Evitar confundir números de página con capítulos.
  const pageOnly =
    /^\s*(?:p[aá]gina\s*)?\d{1,4}\s*$/i;

  function cleanParagraphs(sourceLines) {
    const result = [];
    let buffer = [];

    function flush() {
      const paragraph = buffer
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      if (paragraph) {
        result.push(paragraph);
      }

      buffer = [];
    }

    for (const rawLine of sourceLines) {
      const line = rawLine.replace(/\s+/g, " ").trim();

      if (!line) {
        flush();
        continue;
      }

      if (pageOnly.test(line)) {
        flush();
        continue;
      }

      buffer.push(line);
    }

    flush();

    return result;
  }

  function normalizeTitle(title) {
    return String(title || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function saveChapter() {
    const cleaned = cleanParagraphs(paragraphs);

    if (cleaned.length) {
      chapters.push({
        title: currentTitle,
        paragraphs: cleaned
      });
    }

    paragraphs = [];
  }

  function isHeading(line) {
    if (line.length > 140) return false;

    const numbered = numberedHeading.test(line);
    const named = namedHeading.test(line);

    return numbered || named;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (!line) {
      if (!inContents) {
        paragraphs.push("");
      }
      continue;
    }

    // Detectar el comienzo del índice.
    if (contentsHeader.test(line)) {
      saveChapter();
      inContents = true;
      continue;
    }

    // Ignorar las líneas del índice.
    if (inContents) {
      if (contentsEntry.test(line) || pageOnly.test(line)) {
        continue;
      }

      // Buscar el comienzo del contenido real.
      if (isHeading(line)) {
        inContents = false;
      } else {
        // El índice terminó y comienza el texto.
        inContents = false;
      }
    }

    // Ignorar números de página aislados.
    if (pageOnly.test(line)) {
      continue;
    }

    const isNumbered = numberedHeading.test(line);
    const isNamed = namedHeading.test(line);

    if (
      (isNumbered || isNamed) &&
      line.length <= 140
    ) {
      const newTitle = isNamed
        ? line.replace(/[:.]$/, "").trim()
        : line.trim();

      const sameTitle =
        normalizeTitle(newTitle) ===
        normalizeTitle(currentTitle);

      // Evitar títulos duplicados consecutivos
      // cuando todavía no hay contenido entre ellos.
      if (sameTitle && paragraphs.length === 0) {
        continue;
      }

      saveChapter();

      currentTitle = newTitle;
      continue;
    }

    // El resto pertenece al contenido del capítulo.
    paragraphs.push(line);
  }

  saveChapter();

  // Si no se encontraron encabezados,
  // conservar el libro como una sola sección.
  if (!chapters.length) {
    const cleaned = cleanParagraphs(lines);

    if (!cleaned.length) {
      throw new Error(
        "No se pudo extraer texto legible del PDF."
      );
    }

    chapters.push({
      title: "Texto inicial",
      paragraphs: cleaned
    });
  }

  if (chapters.length > 1000) {
    throw new Error(
      "El archivo contiene más de 1,000 secciones."
    );
  }

  const total = chapters.reduce(
    (sum, chapter) =>
      sum + chapter.paragraphs.reduce(
        (n, paragraph) => n + paragraph.length,
        0
      ),
    0
  );

  if (total > 1000000) {
    throw new Error(
      "El libro supera el límite de un millón de caracteres."
    );
  }

  return { chapters };
}


/* ========================================
   IMPORTAR TXT Y PDF
======================================== */

async function extractImportedText(file) {
  const extension = file.name.split(".").pop().toLowerCase();

  if (extension === "txt") {
    return await file.text();
  }

  if (extension !== "pdf") {
    throw new Error("Selecciona un archivo TXT o PDF.");
  }

  if (!window.pdfjsLib) {
    throw new Error("No se pudo cargar PDF.js. Recarga la página e inténtalo de nuevo.");
  }

  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

  const pdf = await window.pdfjsLib.getDocument({
    data: new Uint8Array(await file.arrayBuffer())
  }).promise;

  const pages = [];

  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();

    const items = content.items
      .filter(x => typeof x.str === "string")
      .map(x => ({
        text: x.str,
        y: x.transform ? x.transform[5] : 0
      }));

    let pageText = "";
    let previousY = null;

    for (const item of items) {
      if (previousY !== null && Math.abs(item.y - previousY) > 4) {
        pageText += "\n";
      } else if (pageText && !pageText.endsWith("\n")) {
        pageText += " ";
      }

      pageText += item.text;
      previousY = item.y;
    }

    pages.push(pageText);
  }

  const text = pages.join("\n\n");

  if (!text.trim()) {
    throw new Error("Este PDF no contiene texto extraíble. Si es un escaneo, necesitará OCR.");
  }

  return text;
}

async function importPrivateBook(event) {
  event.preventDefault();

  const errorEl = $("#importBookError");
  const button = $("#savePrivateBookButton");

  errorEl.textContent = "";

  if (!state.user) {
    $("#importBookDialog").close();
    openAuth("login");
    return;
  }

  const title = $("#privateBookTitle").value.trim();
  const author = $("#privateBookAuthor").value.trim();
  const language = $("#privateBookLanguage").value;
  const file = $("#privateBookFile").files[0];

  if (!title || !author || !file) {
    errorEl.textContent =
      "Completa el título, el autor y selecciona un archivo.";
    return;
  }

  if (!["es", "en"].includes(language)) {
    errorEl.textContent = "Selecciona un idioma válido.";
    return;
  }

  button.disabled = true;
  button.textContent = "Procesando archivo…";

  try {
    const content = splitTextIntoChapters(
      await extractImportedText(file)
    );

    button.textContent = "Guardando libro…";

    const result = await api("/api/private-books", {
      method: "POST",
      body: JSON.stringify({
        title,
        author,
        language,
        content
      })
    });

    state.privateBooks.unshift(result.book);
    renderPrivateBooks();

    $("#importBookForm").reset();
    $("#importBookDialog").close();

    toast("Libro importado correctamente.");
  } catch (error) {
    console.error("Error al importar el libro:", error);
    errorEl.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = "Importar a mi biblioteca";
  }
}

function openImportDialog() {
  if (!state.user) {
    openAuth("login");
    toast("Inicia sesión para importar libros privados.");
    return;
  }

  $("#importBookError").textContent = "";
  $("#importBookDialog").showModal();
}

async function deletePrivateBook(id) {
  const book = state.privateBooks.find(
    b => String(b.id) === String(id)
  );

  if (!book || !confirm(`¿Eliminar "${book.title}" de tus libros privados?`)) {
    return;
  }

  try {
    await api(`/api/private-books/${encodeURIComponent(id)}`, {
      method: "DELETE"
    });

    state.privateBooks = state.privateBooks.filter(
      b => String(b.id) !== String(id)
    );

    if (
      state.currentBook?.isPrivate &&
      String(state.currentBook.id) === String(id)
    ) {
      clearTimeout(state.saveTimer);
      state.translationRequestId++;
      stopSpeech();

      if ($("#readerDialog").open) {
        $("#readerDialog").close();
      }

      state.currentBook = null;
      state.content = null;
      state.translatedChapter = null;
      state.showingTranslation = false;
    }

    renderPrivateBooks();
    toast("Libro privado eliminado.");
  } catch (error) {
    toast(error.message);
  }
}

/* ========================================
   AUTENTICACIÓN
======================================== */

function setAuthMode(mode) {
  state.authMode = mode;

  const register = mode === "register";

  $("#authTitle").textContent =
    register ? "Crea tu cuenta" : "Inicia sesión";

  $("#authIntro").textContent = register
    ? "Guarda tu progreso y continúa leyendo en otros dispositivos."
    : "Continúa donde te quedaste.";

  $("#nameField").classList.toggle("hidden", !register);
  $("#nameField input").required = register;

  $("#authForm [name=password]").autocomplete =
    register ? "new-password" : "current-password";

  $("#authSubmit").textContent =
    register ? "Crear cuenta gratis" : "Iniciar sesión";

  $("#switchLabel").textContent =
    register ? "¿Ya tienes cuenta?" : "¿Aún no tienes cuenta?";

  $("#switchAuth").textContent =
    register ? "Iniciar sesión" : "Crear cuenta";

  $("#authError").textContent = "";
}

function openAuth(mode = "login") {
  setAuthMode(mode);

  if (!$("#authDialog").open) {
    $("#authDialog").showModal();
  }
}

function renderAccount() {
  $("#accountButton").textContent = state.user
    ? `Hola, ${state.user.name.split(/\s+/)[0]}`
    : "Iniciar sesión";

  $("#heroAccount").textContent =
    state.user ? "Mi cuenta" : "Crear cuenta gratis";

  if (state.user) {
    $("#syncStatus").textContent =
      `Sesión iniciada como ${state.user.name}. Tu progreso se sincroniza cuando hay conexión.`;
  }
}

async function refreshUser() {
  try {
    const data = await api("/api/auth/me");

    state.user = data.user;

    if (state.user) {
      const p = await api("/api/progress");

      state.progress = Object.fromEntries(
        (p.progress || []).map(x => [String(x.bookId), x])
      );
    }
  } catch {
    state.user = null;
    state.progress = {};
  }

  renderAccount();
  await loadPrivateBooks();
}

async function submitAuth(event) {
  event.preventDefault();

  $("#authError").textContent = "";

  const body = Object.fromEntries(
    new FormData($("#authForm")).entries()
  );

  const mode = state.authMode;

  const path = mode === "register"
    ? "/api/auth/register"
    : "/api/auth/login";

  $("#authSubmit").disabled = true;
  $("#authSubmit").textContent = "Un momento…";

  try {
    const data = await api(path, {
      method: "POST",
      body: JSON.stringify(body)
    });

    state.user = data.user;

    try {
      const p = await api("/api/progress");

      state.progress = Object.fromEntries(
        (p.progress || []).map(x => [String(x.bookId), x])
      );
    } catch (error) {
      console.error("Error al cargar el progreso:", error);
      toast("Sesión iniciada, pero no se pudo cargar el progreso público.");
    }

    $("#authDialog").close();
    $("#authForm").reset();

    renderAccount();
    await loadPrivateBooks();

    toast(
      mode === "register"
        ? "¡Cuenta creada! Ya puedes leer."
        : "Sesión iniciada."
    );

    if (state.currentBook) {
      if (state.currentBook.isPrivate) {
        await syncPrivateProgressFromServer(state.currentBook.id);
      } else {
        await syncProgressFromServer(state.currentBook.id);
      }
    }
  } catch (error) {
    console.error("Error de autenticación:", error);
    $("#authError").textContent = error.message;
  } finally {
    $("#authSubmit").disabled = false;

    $("#authSubmit").textContent =
      mode === "register"
        ? "Crear cuenta gratis"
        : "Iniciar sesión";
  }
}

async function logout() {
  state.translationRequestId++;

  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch {}

  clearTimeout(state.saveTimer);

  state.user = null;
  state.progress = {};
  state.privateProgress = {};
  state.privateBooks = [];

  if (state.currentBook?.isPrivate) {
    stopSpeech();

    if ($("#readerDialog").open) {
      $("#readerDialog").close();
    }

    state.currentBook = null;
    state.content = null;
    state.translatedChapter = null;
    state.showingTranslation = false;
  }

  renderAccount();
  await loadPrivateBooks();

  toast("Has cerrado sesión.");
}


/* ========================================
   PAGINACIÓN REAL DEL LIBRO
======================================== */

function getReaderScrollContainer() {
  return $("#readerText");
}

function getPagesPerSpread() {
  return window.innerWidth <= 700 ? 1 : 2;
}

function getReaderPageCount() {
  return Math.max(1, state.readerPages.length);
}

function getReadingPosition() {
  return Math.max(0, Number(state.readerPage) || 0);
}


function ensureReaderPageControls() {
  const readerText = $("#readerText");

  if (!readerText || $("#readerPageControls")) return;

  // Obtener el escenario completo del libro
  const bookStage = readerText.closest(".reader-book-stage");

  if (!bookStage) return;

  const controls = document.createElement("div");
  controls.id = "readerPageControls";
  controls.className = "reader-page-controls";

  controls.innerHTML = `
    <button id="readerPagePrev"
      class="button button-outline" type="button">
      ← Anterior
    </button>

    <span id="readerPageStatus" aria-live="polite">
      Página 1 de 1
    </span>

    <button id="readerPageNext"
      class="button" type="button">
      Siguiente →
    </button>
  `;

  // Insertar los controles fuera del libro
  bookStage.insertAdjacentElement("afterend", controls);

  $("#readerPagePrev").addEventListener("click", () => {
    changeReaderPage(-1);
  });

  $("#readerPageNext").addEventListener("click", () => {
    changeReaderPage(1);
  });
}


function updateReaderPageControls() {
  const status = $("#readerPageStatus");
  const previous = $("#readerPagePrev");
  const next = $("#readerPageNext");

  if (!status || !previous || !next) return;

  const total = getReaderPageCount();
  const perSpread = getPagesPerSpread();

  const spread = Math.floor(state.readerPage / perSpread);
  const totalSpreads = Math.ceil(total / perSpread);

  const firstPage = spread * perSpread + 1;
  const lastPage = Math.min(total, firstPage + perSpread - 1);

  status.textContent = firstPage === lastPage
    ? `Página ${firstPage} de ${total}`
    : `Páginas ${firstPage}-${lastPage} de ${total}`;

  previous.disabled = state.readerPage <= 0;
  next.disabled = state.readerPage + perSpread >= total;
}

function animateReaderPageTurn(container, pageClone, pageRect, direction) {
  if (!pageClone || !pageRect) return;

  // Respetar la preferencia de movimiento reducido.
  if (
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }

  const containerRect = container.getBoundingClientRect();

  const sheet = pageClone;

  sheet.classList.add("reader-page-turn-sheet");
  sheet.setAttribute("aria-hidden", "true");

  // Evitar IDs duplicados en el documento.
  sheet.removeAttribute("id");
  sheet.querySelectorAll("[id]").forEach(element => {
    element.removeAttribute("id");
  });

  // Desactivar cualquier control dentro de la copia.
  sheet.querySelectorAll("button, a, input, select, textarea").forEach(element => {
    element.setAttribute("tabindex", "-1");

    if ("disabled" in element) {
      element.disabled = true;
    }
  });

  // Conservar exactamente la posición y dimensiones de la hoja anterior.
  sheet.style.left = `${pageRect.left - containerRect.left}px`;
  sheet.style.top = `${pageRect.top - containerRect.top}px`;
  sheet.style.width = `${pageRect.width}px`;
  sheet.style.height = `${pageRect.height}px`;

  // Avanzar: gira desde el lomo hacia la izquierda.
  // Retroceder: gira desde el lomo hacia la derecha.
  sheet.style.transformOrigin =
    direction > 0 ? "left center" : "right center";

  sheet.classList.add(
    direction > 0
      ? "reader-page-turn-forward"
      : "reader-page-turn-backward"
  );

  container.appendChild(sheet);
  container.dataset.pageTurning = "true";

  let finished = false;

  function finishAnimation() {
    if (finished) return;

    finished = true;
    sheet.remove();

    if (!container.querySelector(".reader-page-turn-sheet")) {
      delete container.dataset.pageTurning;
    }
  }

  sheet.addEventListener("animationend", event => {
    if (event.target === sheet) {
      finishAnimation();
    }
  }, { once: true });

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      sheet.classList.add("is-animating");
    });
  });

  // Protección por si el navegador no dispara animationend.
  window.setTimeout(finishAnimation, 1000);
}



function displayReaderSpread(direction = 0) {
  const container = $("#readerText");
  if (!container) return;

  let turnData = null;

  // Guardar visualmente la hoja anterior antes de cambiar el contenido.
  if (direction !== 0) {
    const oldPages = Array.from(
      container.querySelectorAll(".reader-paper-page:not(.reader-page-turn-sheet)")
    );

    const pageToTurn = direction > 0
      ? oldPages[oldPages.length - 1]
      : oldPages[0];

    if (pageToTurn) {
      turnData = {
        page: pageToTurn.cloneNode(true),
        rect: pageToTurn.getBoundingClientRect()
      };
    }
  }

  const perSpread = getPagesPerSpread();
  const start = Math.floor(state.readerPage / perSpread) * perSpread;

  const visiblePages = state.readerPages.slice(
    start,
    start + perSpread
  );

  // Selección temporal del usuario.
  const selection = state.studySelection;

  // Resaltados guardados en la cuenta.
  const savedHighlights = !state.showingTranslation
    ? (state.studyAnnotations || []).filter(annotation =>
        annotation.type === "highlight" &&
        Number(annotation.chapter) === Number(state.chapter)
      )
    : [];

  // Mostrar las páginas y sus resaltados.
  container.innerHTML = visiblePages.map((html, index) => {
    const pageIndex = start + index;
    const fragments = state.readerPageFragments?.[pageIndex] || [];

    const pageContent = fragments.length
      ? fragments.map(fragment => {
          const text = String(fragment.text || "");
          const fragmentStart = Number(fragment.startOffset) || 0;
          const fragmentEnd = Number.isFinite(Number(fragment.endOffset))
            ? Number(fragment.endOffset)
            : fragmentStart + text.length;

          const paragraphIndex = Number(fragment.paragraphIndex);

          const fragmentHighlights = savedHighlights.filter(annotation =>
            Number(annotation.paragraphIndex) === paragraphIndex &&
            Number(annotation.endOffset) > fragmentStart &&
            Number(annotation.startOffset) < fragmentEnd
          );

          const sameSelection =
            selection &&
            !state.showingTranslation &&
            String(selection.bookId) === String(state.currentBook?.id || "") &&
            Number(selection.chapter) === Number(state.chapter) &&
            Number(selection.paragraphIndex) === paragraphIndex &&
            Number(selection.endOffset) > fragmentStart &&
            Number(selection.startOffset) < fragmentEnd;

          // Crear divisiones según los límites de cada resaltado.
          const boundaries = new Set([fragmentStart, fragmentEnd]);

          fragmentHighlights.forEach(annotation => {
            boundaries.add(
              Math.max(fragmentStart, Number(annotation.startOffset))
            );

            boundaries.add(
              Math.min(fragmentEnd, Number(annotation.endOffset))
            );
          });

          if (sameSelection) {
            boundaries.add(
              Math.max(fragmentStart, Number(selection.startOffset))
            );

            boundaries.add(
              Math.min(fragmentEnd, Number(selection.endOffset))
            );
          }

          const sortedBoundaries = [...boundaries]
            .filter(value =>
              Number.isFinite(value) &&
              value >= fragmentStart &&
              value <= fragmentEnd
            )
            .sort((a, b) => a - b);

          let renderedText = "";

          for (let i = 0; i < sortedBoundaries.length - 1; i++) {
            const segmentStart = sortedBoundaries[i];
            const segmentEnd = sortedBoundaries[i + 1];

            if (segmentEnd <= segmentStart) continue;

            const localStart = segmentStart - fragmentStart;
            const localEnd = segmentEnd - fragmentStart;

            const segmentText = text.slice(localStart, localEnd);

            // La selección temporal tiene prioridad visual.
            const isSelected =
              sameSelection &&
              segmentStart < Number(selection.endOffset) &&
              segmentEnd > Number(selection.startOffset);

            const savedHighlight = fragmentHighlights.find(annotation =>
              segmentStart >= Number(annotation.startOffset) &&
              segmentEnd <= Number(annotation.endOffset)
            );

            let color = null;

            if (isSelected) {
              color = /^#[0-9a-f]{6}$/i.test(state.studySelectionColor)
                ? state.studySelectionColor
                : "#ffe66d";
            } else if (savedHighlight) {
              color = /^#[0-9a-f]{6}$/i.test(savedHighlight.color)
                ? savedHighlight.color
                : "#ffe66d";
            }

            if (color) {
              renderedText +=
                `<mark style="background-color:${color}; text-decoration:underline 2px ${color}; text-underline-offset:2px; border-radius:2px;">` +
                esc(segmentText) +
                `</mark>`;
            } else {
              renderedText += esc(segmentText);
            }
          }

          return `
            <p
              data-paragraph-index="${fragment.paragraphIndex}"
              data-start-offset="${fragment.startOffset}"
              data-end-offset="${fragment.endOffset}"
            >${renderedText}</p>
          `;
        }).join("")
      : html;

    return `
      <article class="reader-paper-page">
        ${pageContent}
        <span class="reader-paper-page-number">
          ${pageIndex + 1}
        </span>
      </article>
    `;
  }).join("");

  updateReaderPageControls();

  // Animar la copia de la hoja anterior sobre la nueva página.
  if (turnData) {
    animateReaderPageTurn(
      container,
      turnData.page,
      turnData.rect,
      direction
    );
  }
}




function changeReaderPage(direction) {
  const container = $("#readerText");

  // Evitar varios giros simultáneos.
  if (container?.dataset.pageTurning === "true") {
    return;
  }

  const perSpread = getPagesPerSpread();
  const total = getReaderPageCount();
  const totalSpreads = Math.ceil(total / perSpread);

  const currentSpread = Math.floor(
    state.readerPage / perSpread
  );

  const nextSpread = Math.max(
    0,
    Math.min(
      totalSpreads - 1,
      currentSpread + direction
    )
  );

  // No avanzar más allá de los límites.
  if (nextSpread === currentSpread) {
    return;
  }

  state.readerPage = nextSpread * perSpread;

  // Enviar la dirección para ejecutar el giro.
  displayReaderSpread(direction > 0 ? 1 : -1);

  // Guardar el progreso normalmente.
  queueProgressSave();
}


function restoreReadingPosition(position) {
  const total = getReaderPageCount();

  state.readerPage = Math.max(
    0,
    Math.min(Number(position) || 0, total - 1)
  );

  displayReaderSpread();
}



function paginateReaderContent(paragraphs, retry = 0) {
  const container = $("#readerText");

  if (!container) return;

  const perSpread = getPagesPerSpread();
  const containerStyle = getComputedStyle(container);

  // ------------------------------------------
  // MEDIR EL ESPACIO REAL DISPONIBLE
  // ------------------------------------------

  const paddingLeft =
    parseFloat(containerStyle.paddingLeft) || 0;

  const paddingRight =
    parseFloat(containerStyle.paddingRight) || 0;

  const paddingTop =
    parseFloat(containerStyle.paddingTop) || 0;

  const paddingBottom =
    parseFloat(containerStyle.paddingBottom) || 0;

  const columnGap =
    parseFloat(containerStyle.columnGap) || 0;

  const contentWidth =
    container.clientWidth - paddingLeft - paddingRight;

  const pageWidth =
    (contentWidth - columnGap * (perSpread - 1)) / perSpread;

  const pageHeight =
    container.clientHeight - paddingTop - paddingBottom;

  if (pageWidth <= 0 || pageHeight <= 0) {
    if (retry < 60) {
      requestAnimationFrame(() => {
        paginateReaderContent(paragraphs, retry + 1);
      });
    }

    return;
  }

  // ------------------------------------------
  // CREAR ELEMENTO DE MEDICIÓN
  // ------------------------------------------

  const probe = document.createElement("article");

  probe.className = "reader-paper-page";
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.left = "-10000px";
  probe.style.top = "0";
  probe.style.width = `${pageWidth}px`;
  probe.style.height = `${pageHeight}px`;

  document.body.appendChild(probe);

  const probeStyle = getComputedStyle(probe);

  const probePaddingBottom =
    parseFloat(probeStyle.paddingBottom) || 0;

  const probeBorderBottom =
    parseFloat(probeStyle.borderBottomWidth) || 0;

  function paragraphFits(element) {
    const pageRect = probe.getBoundingClientRect();
    const paragraphRect = element.getBoundingClientRect();

    const paragraphStyle = getComputedStyle(element);

    const marginBottom =
      parseFloat(paragraphStyle.marginBottom) || 0;

    const contentBottom =
      pageRect.bottom -
      probeBorderBottom -
      probePaddingBottom;

    return (
      paragraphRect.bottom + marginBottom <=
      contentBottom + 1
    );
  }

  // ------------------------------------------
  // ESTADO DE PAGINACIÓN
  // ------------------------------------------

  const pages = [];
  const pageAnchors = [];
  const pageFragments = [];

  let currentPage = [];
  let currentFragments = [];
  let currentStartIndex = null;

  function savePage() {
    if (!currentPage.length) return;

    pages.push(currentPage.join(""));
    pageAnchors.push(currentStartIndex);

    pageFragments.push(currentFragments);

    currentPage = [];
    currentFragments = [];
    currentStartIndex = null;

    probe.innerHTML = "";
  }

  // ------------------------------------------
  // AGREGAR PÁRRAFOS
  // ------------------------------------------

  function addParagraph(text, paragraphIndex) {
    const paragraph = document.createElement("p");

    paragraph.textContent = text;
    probe.appendChild(paragraph);

    // El párrafo cabe completo.
    if (paragraphFits(paragraph)) {
      if (currentStartIndex === null) {
        currentStartIndex = paragraphIndex;
      }

      currentPage.push(`<p>${esc(text)}</p>`);

      currentFragments.push({
        paragraphIndex,
        startOffset: 0,
        endOffset: text.length,
        text
      });

      return;
    }

    probe.removeChild(paragraph);

    // Si ya hay contenido, guardar la página
    // e intentar nuevamente en una página vacía.
    if (currentPage.length) {
      savePage();
      addParagraph(text, paragraphIndex);
      return;
    }

    // ----------------------------------------
    // DIVIDIR PÁRRAFOS DEMASIADO LARGOS
    // CONSERVANDO LOS ÍNDICES ORIGINALES
    // ----------------------------------------

    const words = [...text.matchAll(/\S+/g)];

    // Caso especial: párrafo sin palabras.
    if (!words.length) {
      currentStartIndex = paragraphIndex;

      currentPage.push(`<p>${esc(text)}</p>`);

      currentFragments.push({
        paragraphIndex,
        startOffset: 0,
        endOffset: text.length,
        text
      });

      savePage();
      return;
    }

    let wordPosition = 0;

    while (wordPosition < words.length) {
      let low = wordPosition + 1;
      let high = words.length;
      let best = wordPosition + 1;

      // Buscar la mayor cantidad de palabras
      // que cabe en la página.
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);

        const startOffset = words[wordPosition].index;

        const lastWord = words[middle - 1];

        const endOffset =
          lastWord.index + lastWord[0].length;

        const part = text.slice(
          startOffset,
          endOffset
        );

        const test = document.createElement("p");

        test.textContent = part;
        probe.appendChild(test);

        const fits = paragraphFits(test);

        probe.removeChild(test);

        if (fits) {
          best = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }

      const startOffset = words[wordPosition].index;

      const lastWord = words[best - 1];

      const endOffset =
        lastWord.index + lastWord[0].length;

      const part = text.slice(
        startOffset,
        endOffset
      );

      if (currentStartIndex === null) {
        currentStartIndex = paragraphIndex;
      }

      currentPage.push(`<p>${esc(part)}</p>`);

      currentFragments.push({
        paragraphIndex,
        startOffset,
        endOffset,
        text: part
      });

      wordPosition = best;

      // Guardar cada fragmento en su página.
      savePage();
    }
  }

  // ------------------------------------------
  // PROCESAR TODOS LOS PÁRRAFOS
  // ------------------------------------------

  (Array.isArray(paragraphs) ? paragraphs : [])
    .forEach((paragraph, index) => {
      addParagraph(String(paragraph), index);
    });

  // Guardar la última página.
  savePage();

  // Retirar el elemento de medición.
  probe.remove();

  // ------------------------------------------
  // ACTUALIZAR ESTADO DEL LECTOR
  // ------------------------------------------

  state.readerPages = pages.length ? pages : [""];
  state.readerPageAnchors = pageAnchors;

  // NUEVO: conservar la ubicación exacta
  // de cada fragmento dentro de su párrafo.
  state.readerPageFragments = pageFragments;

  state.readerPage = Math.min(
    state.readerPage,
    state.readerPages.length - 1
  );

  // Mostrar las páginas calculadas.
  displayReaderSpread();
}



/* ========================================
   GUARDAR PROGRESO
======================================== */

function queueProgressSave() {
  if (
    !state.user ||
    !state.currentBook ||
    state.isRestoringProgress
  ) {
    return;
  }

  clearTimeout(state.saveTimer);

  state.saveTimer = setTimeout(async () => {
    const book = state.currentBook;

    if (!book || !state.user) return;

    const payload = {
      chapter: state.chapter,
      position: getReadingPosition()
    };

    const isPrivate = book.isPrivate === true;

    const endpoint = isPrivate
      ? `/api/private-progress/${encodeURIComponent(book.id)}`
      : `/api/progress/${encodeURIComponent(book.id)}`;

    try {
      await api(endpoint, {
        method: "PUT",
        body: JSON.stringify(payload)
      });

      const entry = {
        bookId: book.id,
        ...payload,
        updatedAt: new Date().toISOString()
      };

      if (isPrivate) {
        state.privateProgress[String(book.id)] = entry;
      } else {
        state.progress[String(book.id)] = entry;
      }

      $("#syncStatus").textContent =
        "Progreso guardado en tu cuenta.";
    } catch (error) {
      console.error("Error al guardar el progreso:", error);

      $("#syncStatus").textContent =
        "No se pudo sincronizar. Comprueba tu conexión.";
    }
  }, 700);
}

async function syncPrivateProgressFromServer(bookId) {
  if (!state.user) return;

  state.isRestoringProgress = true;
  clearTimeout(state.saveTimer);

  try {
    const data = await api("/api/private-progress");

    state.privateProgress = Object.fromEntries(
      (data.progress || []).map(item => [
        String(item.bookId),
        item
      ])
    );

    const saved = state.privateProgress[String(bookId)];

    if (
      saved &&
      String(state.currentBook?.id) === String(bookId) &&
      state.currentBook?.isPrivate &&
      state.content?.chapters?.length
    ) {
      state.chapter = Math.max(
        0,
        Math.min(
          Number(saved.chapter) || 0,
          state.content.chapters.length - 1
        )
      );

      renderChapter(saved.position);
    }

    $("#syncStatus").textContent =
      "Progreso del libro privado sincronizado.";

  } catch (error) {
    console.error(
      "Error al sincronizar el progreso privado:",
      error
    );

    $("#syncStatus").textContent =
      "No se pudo sincronizar el progreso privado.";

  } finally {
    state.isRestoringProgress = false;

    if (
      state.currentBook?.isPrivate &&
      String(state.currentBook?.id) === String(bookId) &&
      state.user
    ) {
      queueProgressSave();
    }
  }
}

async function syncProgressFromServer(bookId) {
  if (!state.user) return;

  state.isRestoringProgress = true;
  clearTimeout(state.saveTimer);

  try {
    const data = await api("/api/progress");

    state.progress = Object.fromEntries(
      (data.progress || []).map(x => [
        String(x.bookId),
        x
      ])
    );

    const saved = state.progress[String(bookId)];

    if (
      saved &&
      String(state.currentBook?.id) === String(bookId) &&
      !state.currentBook?.isPrivate &&
      state.content?.chapters?.length
    ) {
      state.chapter = Math.max(
        0,
        Math.min(
          Number(saved.chapter) || 0,
          state.content.chapters.length - 1
        )
      );

      renderChapter(saved.position);
    }

    $("#syncStatus").textContent =
      "Progreso sincronizado con tu cuenta.";

  } catch (error) {
    console.error("Error al sincronizar el progreso:", error);

    $("#syncStatus").textContent =
      "No se pudo sincronizar tu progreso.";

  } finally {
    state.isRestoringProgress = false;

    if (
      !state.currentBook?.isPrivate &&
      String(state.currentBook?.id) === String(bookId) &&
      state.user
    ) {
      queueProgressSave();
    }
  }
}
/* ========================================
   ABRIR LIBROS
======================================== */

async function openBook(id) {
  try {
    state.translationRequestId++;
    const data = await api(
      `/api/books/${encodeURIComponent(id)}`
    );

    clearTimeout(state.saveTimer);
    stopSpeech();

    state.currentBook = {
      ...data.book,
      isPrivate: false
    };

    state.content = data.content;
    state.chapter = 0;
    state.translatedChapter = null;
    state.showingTranslation = false;

    $("#readerBookTitle").textContent = data.book.title;
    $("#readerAuthor").textContent = `por ${data.book.author}`;
    $("#readerCategory").textContent = data.book.category;
    $("#readerRights").textContent = data.book.rights_note;

    $("#readerDialog").showModal();

    document.body.classList.add("reader-open");

    renderChapter();

    if (state.user) {
      await syncProgressFromServer(id);
    } else {
      $("#syncStatus").textContent =
        "Inicia sesión para sincronizar tu progreso entre dispositivos.";
    }
  } catch (error) {
    console.error("Error al abrir el libro:", error);
    toast(error.message);
  }
}

/* ========================================
   RECUPERAR ANOTACIONES DEL LIBRO
======================================== */


async function loadStudyAnnotations(bookId, isPrivate = false) {
  const status = $("#studySelectionStatus");

  if (status) {
    status.textContent = "Comprobando sesión para recuperar anotaciones...";
  }

  console.log("Iniciando recuperación de anotaciones:", {
    bookId,
    isPrivate,
    user: !!state.user
  });

  if (!state.user) {
    state.studyAnnotations = [];

    if (status) {
      status.textContent =
        "No se detectó una sesión activa para recuperar las anotaciones.";
    }

    return;
  }

  const endpoint = isPrivate
    ? `/api/annotations?private=1&bookId=${encodeURIComponent(bookId)}`
    : `/api/annotations?bookId=${encodeURIComponent(bookId)}`;

  try {
    const data = await api(endpoint);

    state.studyAnnotations = Array.isArray(data.annotations)
      ? data.annotations
      : [];

   console.log(
  "DETALLE DE ANOTACIONES:",
  JSON.stringify(data.annotations, null, 2)
);
    
   if (status) {
  status.textContent =
    `Anotaciones recuperadas: ${state.studyAnnotations.length}`;
   }

    if (state.content?.chapters?.length) {
  renderChapter(getReadingPosition());
    }

  } catch (error) {
    console.error("Error al recuperar anotaciones:", error);

    if (status) {
      status.textContent =
        `Error al recuperar anotaciones: ${error.message}`;
    }

    state.studyAnnotations = [];
  }
}


async function openPrivateBook(id) {
    try {
    state.translationRequestId++;

    const data = await api(
      `/api/private-books/${encodeURIComponent(id)}`
    );

    clearTimeout(state.saveTimer);
    stopSpeech();

    state.currentBook = {
      ...data.book,
      category: "Mi biblioteca privada",
      rights_note: "Libro privado de tu cuenta.",
      isPrivate: true
    };

      alert(
  "DATOS DEL LIBRO\n" +
  "isPrivate: " + state.currentBook.isPrivate + "\n" +
  "language: " + state.currentBook.language
);

      console.log("DATOS DEL LIBRO:", {
  isPrivate: state.currentBook.isPrivate,
  language: state.currentBook.language
});

    state.content = data.content;
    state.chapter = 0;
    state.translatedChapter = null;
    state.showingTranslation = false;

    $("#readerBookTitle").textContent = data.book.title;
    $("#readerAuthor").textContent = `por ${data.book.author}`;
    $("#readerCategory").textContent = "Mi biblioteca privada";
    $("#readerRights").textContent = "Libro privado de tu cuenta.";

    $("#readerDialog").showModal();

    document.body.classList.add("reader-open");

    renderChapter();

       if (state.user) {
      await syncPrivateProgressFromServer(id);

      // Recuperar anotaciones guardadas del libro.
      await loadStudyAnnotations(id, true);

    } else {
      state.studyAnnotations = [];

      $("#syncStatus").textContent =
        "Inicia sesión para guardar tu progreso.";
    }

    // Recuperar traducción del capítulo restaurado.
    await loadSavedTranslationForCurrentChapter();
    
 } catch (error) {
    console.error("Error al abrir el libro privado:", error);
    toast(error.message);
  }
}

/* ========================================
   TRADUCCIÓN POR BLOQUES
======================================== */

function canTranslateCurrentBook() {
  return state.currentBook?.isPrivate === true &&
    ["en", "es"].includes(
      String(state.currentBook?.language || "")
        .trim()
        .toLowerCase()
    );
}

function updateTranslationButton() {
  const button = $("#translateButton");

  if (!button) return;

  const available = canTranslateCurrentBook();

  button.hidden = !available;

  if (!available) return;

  button.textContent = state.showingTranslation
    ? "Ver original"
    : "🌐 Traducir capítulo";
}

async function translateCurrentChapter() {
  const button = $("#translateButton");

  if (!canTranslateCurrentBook()) {
    toast("La traducción está disponible para libros privados en inglés.");
    return;
  }

  const bookId = String(state.currentBook.id);
  const chapterIndex = state.chapter;

  if (
    state.translatedChapter?.bookId === bookId &&
    state.translatedChapter?.chapter === chapterIndex
  ) {
    toggleChapterTranslation();
    return;
  }

  if (button) {
    button.disabled = true;
    button.textContent = "Preparando traducción…";
  }

  try {
    stopSpeech();

    const originalParagraphs =
      state.content?.chapters?.[chapterIndex]?.paragraphs;

    if (!Array.isArray(originalParagraphs)) {
      throw new Error("No se encontraron los párrafos del capítulo.");
    }

    const total = originalParagraphs.length;

    const translatedParagraphs = new Array(total).fill("");

    let startIndex = 0;
    let completed = false;

    while (!completed) {

      // Evitar aplicar resultados a otro libro o capítulo.

      if (
        String(state.currentBook?.id) !== bookId ||
        state.chapter !== chapterIndex
      ) {
        return;
      }

      if (button) {
        button.textContent =
          `Traduciendo… ${Math.min(startIndex, total)}/${total}`;
      }

      const result = await api(
        `/api/private-books/${encodeURIComponent(bookId)}/translate`,
        {
          method: "POST",
          body: JSON.stringify({
            chapter: chapterIndex,
            startIndex,
            batchSize: 3
          })
        }
      );

      if (
        String(state.currentBook?.id) !== bookId ||
        state.chapter !== chapterIndex
      ) {
        return;
      }

      if (!result?.ok) {
        throw new Error(
          result?.error || "No se pudo traducir el bloque."
        );
      }

      // Recibir los párrafos traducidos en este bloque.

      if (Array.isArray(result.items)) {
        for (const item of result.items) {
          if (
            Number.isInteger(item.index) &&
            item.index >= 0 &&
            item.index < total &&
            typeof item.text === "string"
          ) {
            translatedParagraphs[item.index] = item.text;
          }
        }
      }

      // Al terminar, el servidor devuelve el capítulo completo.

      if (
        result.complete === true &&
        Array.isArray(result.paragraphs) &&
        result.paragraphs.length === total
      ) {
        translatedParagraphs.splice(
          0,
          total,
          ...result.paragraphs
        );

        completed = true;
        break;
      }

      // El servidor indica dónde continuar.

      if (
        !Number.isInteger(result.nextIndex) ||
        result.nextIndex < 0 ||
        result.nextIndex >= total
      ) {
        throw new Error(
          "El servidor devolvió una posición de avance no válida."
        );
      }

      if (button) {
        button.textContent =
          `Traduciendo… ${result.completed}/${total} (${result.progress}%)`;
      }

      startIndex = result.nextIndex;
    }

    if (
      String(state.currentBook?.id) !== bookId ||
      state.chapter !== chapterIndex
    ) {
      return;
    }

    state.translatedChapter = {
      bookId,
      chapter: chapterIndex,
      title:
        state.content.chapters[chapterIndex].title,
      paragraphs: translatedParagraphs
    };

    state.showingTranslation = true;

    renderChapter();

    toast("Capítulo traducido y guardado correctamente.");

  } catch (error) {
    console.error("Error al traducir el capítulo:", error);

    toast(
      error.message ||
      "No se pudo completar la traducción. Puedes intentarlo nuevamente."
    );

  } finally {
    if (button) {
      button.disabled = false;
    }

    updateTranslationButton();
  }
}
function toggleChapterTranslation() {
  const translated = state.translatedChapter;
  const currentBookId = String(state.currentBook?.id ?? "");

  if (
    !translated ||
    translated.bookId !== currentBookId ||
    translated.chapter !== state.chapter
  ) {
    state.showingTranslation = false;
    updateTranslationButton();
    return;
  }

  state.showingTranslation = !state.showingTranslation;

  renderChapter();

  toast(
    state.showingTranslation
      ? "Mostrando traducción al español."
      : "Mostrando texto original."
  );
}

/* ========================================
   RENDERIZAR CAPÍTULO
======================================== */

function renderChapter(positionToRestore = null) {
  if (!state.content?.chapters?.length) return;

  const chapters = state.content.chapters;

  state.chapter = Math.max(
    0,
    Math.min(state.chapter, chapters.length - 1)
  );

  const originalChapter = chapters[state.chapter];

  const hasCurrentTranslation =
    state.showingTranslation &&
    state.translatedChapter?.bookId === String(state.currentBook?.id) &&
    state.translatedChapter?.chapter === state.chapter;

  const chapter = hasCurrentTranslation
    ? state.translatedChapter
    : originalChapter;

  $("#chapterTitle").textContent =
    chapter.title || originalChapter.title;

  $("#readerText").innerHTML = "";
  $("#readerText").style.fontSize = `${state.fontSize}px`;

  state.readerPages = [];
  state.readerPage = 0;

  ensureReaderPageControls();

  $("#chapterList").innerHTML = chapters.map((item, index) => `
  <button
    class="chapter-item ${index === state.chapter ? "active" : ""}"
    data-chapter="${index}"
    title="${esc(item.title)}">

    <span class="chapter-number">${index + 1}</span>

    <span class="chapter-name">${esc(item.title)}</span>

  </button>
`).join("");
  


  $("#prevChapter").disabled = state.chapter === 0;

  $("#nextChapter").disabled =
    state.chapter >= chapters.length - 1;

  $("#nextChapter").textContent =
    state.chapter >= chapters.length - 1
      ? "Fin del libro"
      : "Siguiente capítulo →";

  updateTranslationButton();

  const paragraphs = chapter.paragraphs || [];

  requestAnimationFrame(() => {
    paginateReaderContent(paragraphs);

    if (positionToRestore !== null) {
      restoreReadingPosition(positionToRestore);
    }

    queueProgressSave();
  });
}

/* ========================================
   NARRACIÓN DE VOZ
======================================== */

function stopSpeech() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }

  state.utterance = null;

  const button = $("#listenButton");

  if (button) {
    button.textContent = "▶ Escuchar capítulo";
  }
}

function toggleSpeech() {
  if (!("speechSynthesis" in window)) {
    toast("Este navegador no ofrece narración de texto.");
    return;
  }

  if (window.speechSynthesis.speaking) {
    stopSpeech();
    return;
  }

  const originalChapter =
    state.content?.chapters?.[state.chapter];

  if (!originalChapter) return;

  const isTranslated =
    state.showingTranslation &&
    state.translatedChapter?.bookId === String(state.currentBook?.id) &&
    state.translatedChapter?.chapter === state.chapter;

  const chapter = isTranslated
    ? state.translatedChapter
    : originalChapter;

  const utterance = new SpeechSynthesisUtterance(
    `${chapter.title || originalChapter.title}. ${(chapter.paragraphs || []).join(". ")}`
  );

  const language = isTranslated
    ? "es-MX"
    : (state.currentBook?.language === "en" ? "en-US" : "es-MX");

  utterance.lang = language;
  utterance.rate = 0.92;

  const voices = window.speechSynthesis.getVoices();

  const matchingVoice = voices.find(
    voice => voice.lang.toLowerCase() === language.toLowerCase()
  );

  if (matchingVoice) {
    utterance.voice = matchingVoice;
  }

  utterance.onend = () => {
    state.utterance = null;

    const button = $("#listenButton");

    if (button) {
      button.textContent = "▶ Escuchar capítulo";
    }
  };

  utterance.onerror = () => {
    state.utterance = null;

    const button = $("#listenButton");

    if (button) {
      button.textContent = "▶ Escuchar capítulo";
    }

    toast("No se pudo reproducir la voz en este dispositivo.");
  };

  state.utterance = utterance;

  window.speechSynthesis.speak(utterance);

  const button = $("#listenButton");

  if (button) {
    button.textContent = "Ⅱ Detener narración";
  }
}

/* ========================================
   EVENTOS SEGUROS
======================================== */

function bindEvent(selector, eventName, handler, options) {
  const element = $(selector);

  if (element) {
    element.addEventListener(eventName, handler, options);
  }
}


/* ==========================================
   CINTA DE CAPÍTULOS - DESLIZAMIENTO TÁCTIL
========================================== */

function enableChapterStripDragging() {
  const strip = $("#chapterList");

  if (!strip || strip.dataset.dragEnabled === "true") {
    return;
  }

  strip.dataset.dragEnabled = "true";

  let startX = 0;
  let startY = 0;
  let startScrollLeft = 0;
  let activePointer = null;
  let dragging = false;
  let suppressClick = false;

  strip.addEventListener("pointerdown", event => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }

    activePointer = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    startScrollLeft = strip.scrollLeft;
    dragging = false;

    strip.classList.remove("is-dragging");

  });

  strip.addEventListener("pointermove", event => {
    if (event.pointerId !== activePointer) return;

    const deltaX = event.clientX - startX;
    const deltaY = event.clientY - startY;

    if (
      !dragging &&
      Math.abs(deltaX) > 7 &&
      Math.abs(deltaX) > Math.abs(deltaY)
    ) {
      dragging = true;
      strip.classList.add("is-dragging");

      if (strip.setPointerCapture) {
        strip.setPointerCapture(event.pointerId);
      }
    }

    if (dragging) {
      strip.scrollLeft = startScrollLeft - deltaX;

      if (event.cancelable) {
        event.preventDefault();
      }
    }
  });

  function finishDragging(event) {
    if (event.pointerId !== activePointer) return;

    if (dragging) {
      suppressClick = true;

      window.setTimeout(() => {
        suppressClick = false;
      }, 400);
    }

    activePointer = null;
    dragging = false;
    strip.classList.remove("is-dragging");
  }

  strip.addEventListener("pointerup", finishDragging);
  strip.addEventListener("pointercancel", finishDragging);

  strip.addEventListener("click", event => {
    if (suppressClick) {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressClick = false;
    }
  }, true);
}


/* CATÁLOGO */

bindEvent("#searchInput", "input", renderBooks);
bindEvent("#categorySelect", "change", renderBooks);

bindEvent("#bookGrid", "click", event => {
  const button = event.target.closest("[data-read]");

  if (button) {
    openBook(button.dataset.read);
  }
});

/* CUENTA */

bindEvent("#accountButton", "click", () => {
  if (state.user) {
    if (confirm("¿Quieres cerrar tu sesión?")) {
      logout();
    }
  } else {
    openAuth("login");
  }
});

bindEvent("#heroAccount", "click", () => {
  if (state.user) {
    toast("Tu progreso está asociado a tu cuenta.");
  } else {
    openAuth("register");
  }
});

bindEvent("#switchAuth", "click", () => {
  setAuthMode(
    state.authMode === "login" ? "register" : "login"
  );
});

bindEvent("#authForm", "submit", submitAuth);

/* IMPORTACIÓN */

bindEvent("#importBookButton", "click", openImportDialog);
bindEvent("#importBookForm", "submit", importPrivateBook);

bindEvent("#closeImportBookDialog", "click", () => {
  const dialog = $("#importBookDialog");

  if (dialog) {
    dialog.close();
  }
});

/* BIBLIOTECA PRIVADA */

bindEvent("#privateBookGrid", "click", event => {
  const readButton = event.target.closest("[data-private-read]");
  const deleteButton = event.target.closest("[data-private-delete]");

  if (readButton) {
    openPrivateBook(readButton.dataset.privateRead);
  }

  if (deleteButton) {
    deletePrivateBook(deleteButton.dataset.privateDelete);
  }
});

/* LECTOR */

bindEvent("#closeReader", "click", () => {
  stopSpeech();

  const dialog = $("#readerDialog");

  if (dialog?.open) {
    dialog.close();
  }

  document.body.classList.remove("reader-open");
});

bindEvent("#readerDialog", "close", () => {
  stopSpeech();

  document.body.classList.remove("reader-open");
});



window.addEventListener("resize", () => {
  if (!state.content?.chapters?.length) return;

  const chapter = state.showingTranslation
    ? state.translatedChapter
    : state.content.chapters[state.chapter];

  if (!chapter?.paragraphs) return;

  const paragraphAnchor = getCurrentParagraphAnchor();

  requestAnimationFrame(() => {
    paginateReaderContent(chapter.paragraphs);
    restoreParagraphAnchor(paragraphAnchor);
  });
});

/* ========================================
   RECUPERAR TRADUCCIÓN GUARDADA
======================================== */

async function loadSavedTranslationForCurrentChapter() {
  if (!canTranslateCurrentBook() || !state.user) {
    return;
  }

  const bookId = String(state.currentBook.id);
  const chapterIndex = state.chapter;

  // Identificador para descartar consultas antiguas.
  const requestId = ++state.translationRequestId;

  try {
    const originalParagraphs =
      state.content?.chapters?.[chapterIndex]?.paragraphs;

    if (!Array.isArray(originalParagraphs)) {
      return;
    }

    const result = await api(
      `/api/private-books/${encodeURIComponent(bookId)}/translate?chapter=${chapterIndex}`
    );

    // Evitar aplicar una respuesta a otro capítulo o libro.
    if (
      requestId !== state.translationRequestId ||
      String(state.currentBook?.id) !== bookId ||
      state.chapter !== chapterIndex
    ) {
      return;
    }

    if (
      result?.complete !== true ||
      !Array.isArray(result.paragraphs) ||
      result.paragraphs.length !== originalParagraphs.length
    ) {
      return;
    }

    state.translatedChapter = {
      bookId,
      chapter: chapterIndex,
      title:
        result.title ||
        state.content.chapters[chapterIndex].title,
      paragraphs: result.paragraphs
    };

    state.showingTranslation = true;

    stopSpeech();
    renderChapter();

  } catch (error) {
    console.error(
      "Error al recuperar la traducción guardada:",
      error
    );
  }
}

function getCurrentParagraphAnchor() {
  const anchors = state.readerPageAnchors || [];

  return anchors[state.readerPage] ?? 0;
}


function restoreParagraphAnchor(paragraphIndex) {
  const anchors = state.readerPageAnchors || [];

  let targetPage = anchors.findIndex(
    index => index === paragraphIndex
  );

  if (targetPage === -1) {
    for (let i = 0; i < anchors.length; i++) {
      if (anchors[i] <= paragraphIndex) {
        targetPage = i;
      } else {
        break;
      }
    }
  }

  state.readerPage = Math.max(0, targetPage);

  state.readerPage = Math.min(
    state.readerPage,
    state.readerPages.length - 1
  );

  displayReaderSpread();

  queueProgressSave();
}

/* TAMAÑO DE LETRA */

bindEvent("#fontDown", "click", () => {
  const paragraphAnchor = getCurrentParagraphAnchor();

  state.fontSize = Math.max(15, state.fontSize - 1);

  const readerText = $("#readerText");

  if (readerText) {
    readerText.style.fontSize = `${state.fontSize}px`;

    const paragraphs = state.showingTranslation
      ? state.translatedChapter?.paragraphs
      : state.content?.chapters?.[state.chapter]?.paragraphs;

    if (paragraphs) {
      requestAnimationFrame(() => {
        paginateReaderContent(paragraphs);
        restoreParagraphAnchor(paragraphAnchor);
      });
    }
  }
});

/* ========================================
   NAVEGACIÓN ENTRE CAPÍTULOS
======================================== */

bindEvent("#chapterList", "click", event => {
  const button = event.target.closest("[data-chapter]");

  if (!button) return;

  const chapterIndex = Number(button.dataset.chapter);

  if (
    !Number.isInteger(chapterIndex) ||
    chapterIndex < 0 ||
    chapterIndex >= state.content.chapters.length ||
    chapterIndex === state.chapter
  ) {
    return;
  }

  stopSpeech();

  state.chapter = chapterIndex;
  state.translatedChapter = null;
  state.showingTranslation = false;

  renderChapter();

  loadSavedTranslationForCurrentChapter();
});

bindEvent("#prevChapter", "click", () => {
  if (state.chapter > 0) {
    stopSpeech();

    state.chapter--;
    state.translatedChapter = null;
    state.showingTranslation = false;

    renderChapter();

    loadSavedTranslationForCurrentChapter();
  }
});

bindEvent("#nextChapter", "click", () => {
  if (
    state.content &&
    state.chapter < state.content.chapters.length - 1
  ) {
    stopSpeech();

    state.chapter++;
    state.translatedChapter = null;
    state.showingTranslation = false;

    renderChapter();

    loadSavedTranslationForCurrentChapter();
  }
});

/* ========================================
   HERRAMIENTAS DE LECTURA: OCULTAR / MOSTRAR
======================================== */

bindEvent("#toggleStudyPanel", "click", () => {
  const tools = $("#studyTools");
  const button = $("#toggleStudyPanel");

  if (!tools || !button) return;

  const isExpanded = button.getAttribute("aria-expanded") === "true";

  if (isExpanded) {
    tools.hidden = true;
    tools.style.setProperty("display", "none", "important");

    button.setAttribute("aria-expanded", "false");
    button.textContent = "Mostrar";
  } else {
    tools.hidden = false;
    tools.style.removeProperty("display");

    button.setAttribute("aria-expanded", "true");
    button.textContent = "Ocultar";
  }
});

/* TEMA Y NARRACIÓN */

bindEvent("#themeToggle", "click", () => {
  const dialog = $("#readerDialog");

  if (dialog) {
    dialog.classList.toggle("dark-reader");
  }
});

bindEvent("#listenButton", "click", toggleSpeech);

/* ========================================
   HERRAMIENTAS DE LECTURA: SELECCIÓN
======================================== */

state.studySelection = null;
state.studySelectionColor = "#ffe66d";

function getStudyParagraph(element) {
  if (!element) return null;

  if (element.nodeType === Node.TEXT_NODE) {
    element = element.parentElement;
  }

  return element?.closest("p[data-paragraph-index]") || null;
}

function getStudyTextOffset(paragraph, node, offset) {
  const range = document.createRange();

  range.selectNodeContents(paragraph);
  range.setEnd(node, offset);

  return range.toString().length;
}

function updateStudySelection() {
  const status = $("#studySelectionStatus");

  if (!status) return;

  if (state.showingTranslation) {
    state.studySelection = null;

    status.textContent =
      "Las anotaciones están disponibles únicamente sobre el texto original.";

    return;
  }

  const selection = window.getSelection();

  if (!selection || selection.isCollapsed || !selection.rangeCount) {
    return;
  }

  const range = selection.getRangeAt(0);

  const startParagraph = getStudyParagraph(range.startContainer);
  const endParagraph = getStudyParagraph(range.endContainer);

  if (!startParagraph || startParagraph !== endParagraph) {
    state.studySelection = null;

    status.textContent =
      "Selecciona un fragmento dentro de un solo párrafo.";

    return;
  }

  const paragraphIndex = Number(
    startParagraph.dataset.paragraphIndex
  );

  const baseOffset = Number(
    startParagraph.dataset.startOffset
  );

  const startOffset =
    baseOffset +
    getStudyTextOffset(
      startParagraph,
      range.startContainer,
      range.startOffset
    );

  const endOffset =
    baseOffset +
    getStudyTextOffset(
      startParagraph,
      range.endContainer,
      range.endOffset
    );

  const selectedText = range.toString();

  if (
    !Number.isInteger(paragraphIndex) ||
    !selectedText.trim() ||
    endOffset <= startOffset
  ) {
    state.studySelection = null;
    return;
  }

  state.studySelection = {
    bookId: String(state.currentBook?.id || ""),
    chapter: state.chapter,
    paragraphIndex,
    startOffset,
    endOffset,
    selectedText
  };

  status.textContent =
    `Texto seleccionado: "${selectedText}"`;
  
}

/* Detectar selección con ratón y teclado. */
bindEvent("#readerText", "mouseup", updateStudySelection);
bindEvent("#readerText", "keyup", updateStudySelection);
bindEvent("#readerText", "touchend", () => {
  setTimeout(updateStudySelection, 100);
});

document.addEventListener("selectionchange", () => {
  const selection = window.getSelection();

  if (
    selection &&
    !selection.isCollapsed &&
    $("#readerText")?.contains(selection.anchorNode)
  ) {
    updateStudySelection();
  }
});
/* Seleccionar color de resaltado. */

/* ========================================
   GUARDAR RESALTADOS
======================================== */

async function saveStudyHighlight() {
  const selection = state.studySelection;
  const status = $("#studySelectionStatus");

  if (!selection || !state.currentBook) return;

  if (!state.user) {
    if (status) {
      status.textContent =
        "Inicia sesión para guardar tus resaltados.";
    }
    return;
  }

  const isPrivate = state.currentBook.isPrivate === true;

  const endpoint = isPrivate
    ? "/api/annotations?private=1"
    : "/api/annotations";

  const payload = {
    bookId: selection.bookId,
    isPrivate: isPrivate,
    type: "highlight",
    chapter: selection.chapter,
    paragraphIndex: selection.paragraphIndex,
    startOffset: selection.startOffset,
    endOffset: selection.endOffset,
    selectedText: selection.selectedText,
    color: state.studySelectionColor
  };

  try {
    await api(endpoint, {
      method: "POST",
      body: JSON.stringify(payload)
    });

    if (status) {
      status.textContent =
        "¡Resaltado guardado en tu cuenta!";
    }

  } catch (error) {
    console.error("Error al guardar el resaltado:", error);

    if (status) {
      status.textContent =
        "No se pudo guardar el resaltado. Inténtalo nuevamente.";
    }
  }
}


async function saveStudyBookmark() {
  const status = $("#studySelectionStatus");

  if (!state.currentBook) return;

  if (!state.user) {
    if (status) {
      status.textContent =
        "Inicia sesión para guardar tus páginas marcadas.";
    }
    return;
  }

  const bookId = String(state.currentBook.id || "");
  const chapter = Number(state.chapter);
  const pageNumber = Number(state.readerPage) + 1;
  const isPrivate = state.currentBook.isPrivate === true;

  if (!bookId || !Number.isInteger(chapter) || chapter < 0 ||
      !Number.isInteger(pageNumber) || pageNumber < 1) {
    if (status) {
      status.textContent = "No se pudo identificar la página actual.";
    }
    return;
  }

  const alreadySaved = (state.studyAnnotations || []).some(
    annotation =>
      annotation.type === "bookmark" &&
      Number(annotation.chapter) === chapter &&
      Number(annotation.pageNumber) === pageNumber
  );

  if (alreadySaved) {
    if (status) {
      status.textContent = "Esta página ya está marcada.";
    }
    return;
  }

  const endpoint = isPrivate
    ? "/api/annotations?private=1"
    : "/api/annotations";

  const payload = {
    bookId,
    isPrivate,
    type: "bookmark",
    chapter,
    paragraphIndex: 0,
    startOffset: 0,
    pageNumber
  };

  try {
    const result = await api(endpoint, {
      method: "POST",
      body: JSON.stringify(payload)
    });

    state.studyAnnotations.push({
      id: result.id,
      type: "bookmark",
      chapter,
      paragraphIndex: 0,
      startOffset: 0,
      pageNumber
    });

    if (status) {
      status.textContent =
        `¡Página ${pageNumber} del capítulo ${chapter + 1} marcada correctamente!`;
    }

  } catch (error) {
    console.error("Error al marcar la página:", error);

    if (status) {
      status.textContent =
        "No se pudo marcar la página. Inténtalo nuevamente.";
    }
  }
      }
    

/* ========================================
   SELECCIONAR COLOR DE RESALTADO
======================================== */

document.querySelectorAll(".highlight-color").forEach(button => {
  button.addEventListener("click", async () => {
    state.studySelectionColor =
      button.dataset.highlightColor;

    const status = $("#studySelectionStatus");

    if (state.studySelection) {
      displayReaderSpread();
      await saveStudyHighlight();

    } else if (status) {
      status.textContent =
        "Color seleccionado. Primero selecciona un fragmento del libro.";
    }
  });
});

/* ========================================
   ABRIR Y CANCELAR NOTA PERSONAL
======================================== */

bindEvent("#addStudyNote", "click", () => {
  const editor = $("#studyNoteEditor");
  const textarea = $("#studyNoteText");
  const status = $("#studySelectionStatus");

  if (!state.studySelection) {
    if (status) {
      status.textContent =
        "Primero selecciona un fragmento del libro para añadir una nota.";
    }
    return;
  }

  if (!state.user) {
    if (status) {
      status.textContent =
        "Inicia sesión para guardar tus notas personales.";
    }
    return;
  }

  editor?.classList.remove("hidden");

  if (textarea) {
    textarea.value = "";
    textarea.focus();
  }

  if (status) {
    status.textContent =
      "Escribe tu nota sobre el fragmento seleccionado.";
  }
});

bindEvent("#cancelStudyNote", "click", () => {
  $("#studyNoteEditor")?.classList.add("hidden");

  const textarea = $("#studyNoteText");

  if (textarea) {
    textarea.value = "";
  }

  const status = $("#studySelectionStatus");

  if (status) {
    status.textContent = "Edición de nota cancelada.";
  }
});

/* ========================================
   GUARDAR NOTA PERSONAL
======================================== */

bindEvent("#saveStudyNote", "click", async () => {

  const selection = state.studySelection;
  const textarea = $("#studyNoteText");
  const status = $("#studySelectionStatus");

  if (!selection || !state.currentBook) return;

  const note = textarea?.value.trim();

  if (!note) {
    if (status) {
      status.textContent =
        "Escribe una nota antes de guardarla.";
    }
    return;
  }

  if (!state.user) {
    if (status) {
      status.textContent =
        "Inicia sesión para guardar tus notas.";
    }
    return;
  }

  const isPrivate =
    state.currentBook.isPrivate === true;

  const endpoint = isPrivate
    ? "/api/annotations?private=1"
    : "/api/annotations";

  const payload = {
    bookId: selection.bookId,
    isPrivate: isPrivate,
    type: "note",
    chapter: selection.chapter,
    paragraphIndex: selection.paragraphIndex,
    startOffset: selection.startOffset,
    endOffset: selection.endOffset,
    selectedText: selection.selectedText,
    note: note
  };

  try {

    await api(endpoint, {
      method: "POST",
      body: JSON.stringify(payload)
    });

    await loadStudyAnnotations(
      selection.bookId,
      isPrivate
    );

    $("#studyNoteEditor")?.classList.add("hidden");

    if (textarea) {
      textarea.value = "";
    }

    if (status) {
      status.textContent =
        "¡Nota personal guardada correctamente!";
    }

  } catch (error) {

    console.error("Error al guardar la nota:", error);

    if (status) {
      status.textContent =
        "No se pudo guardar la nota. Inténtalo nuevamente.";
    }

  }

});

bindEvent("#addStudyBookmark", "click", () => {
  saveStudyBookmark();
});

/* ========================================
   MOSTRAR MIS ANOTACIONES
======================================== */



 bindEvent("#viewStudyNotes", "click", () => {

  const list = $("#studyAnnotationsList");
  const content = $("#studyAnnotationsContent");
  const annotations = state.studyAnnotations || [];

  if (!list || !content) return;

  list.classList.remove("hidden");

  if (annotations.length === 0) {
    content.innerHTML =
      "<p>Todavía no tienes anotaciones en este libro.</p>";
    return;
  }

  content.innerHTML = annotations.map((annotation, index) => {

    const isNote = annotation.type === "note";
const isBookmark = annotation.type === "bookmark";

const title = isBookmark
  ? "◇ Página marcada"
  : isNote
    ? "✎ Nota personal"
    : "🖍 Resaltado";

    const selectedText = escapeHTML(
      annotation.selectedText || ""
    );

    const noteText = escapeHTML(
      annotation.note || ""
    );

    const color = /^#[0-9a-fA-F]{6}$/.test(annotation.color || "")
      ? annotation.color
      : "#ffe66d";

    return `
      <article class="study-annotation-item">

        <strong>${title}</strong>

        ${isBookmark ? `
  <p class="study-annotation-note">
    Página ${Number(annotation.pageNumber)} · Capítulo ${Number(annotation.chapter) + 1}
  </p>
` : `
  <p class="study-annotation-quote">
    "${selectedText}"
  </p>
`}

        ${isNote ? `
  <p class="study-annotation-note">
    ${noteText}
  </p>
` : !isBookmark ? `
  <span
    class="study-annotation-color"
    style="background:${color}"
  ></span>
` : ""}

        ${!isBookmark ? `
  <small>
    Capítulo ${Number(annotation.chapter) + 1}
  </small>
` : ""}
        <button
  type="button"
  class="go-to-annotation"
  data-annotation-index="${index}"
>${isBookmark ? "Ir a la página →" : "Ir al fragmento →"}
</button>

<button
  type="button"
  class="delete-annotation"
  data-annotation-index="${index}"
>
  Eliminar anotación
</button>


      </article>
    `;

  }).join("");

});



/* ========================================
   IR AL FRAGMENTO O PÁGINA MARCADA
======================================== */

bindEvent("#studyAnnotationsContent", "click", async event => {
  const button = event.target.closest(".go-to-annotation");

  if (!button) return;

  const index = Number(button.dataset.annotationIndex);
  const annotation = state.studyAnnotations?.[index];

  if (!annotation) return;

  const chapterIndex = Number(annotation.chapter);

  if (
    !Number.isInteger(chapterIndex) ||
    chapterIndex < 0 ||
    chapterIndex >= state.content.chapters.length
  ) {
    return;
  }

  state.chapter = chapterIndex;
  state.showingTranslation = false;
  state.translatedChapter = null;

  // Preparar la posición temporal.
  state.studySelection = null;

  renderChapter();

  // Esperar a que termine la paginación.
  for (let attempt = 0; attempt < 60; attempt++) {
    await new Promise(resolve => requestAnimationFrame(resolve));

    if (state.readerPageFragments?.length) break;
  }

  if (annotation.type === "bookmark") {
    const pageNumber = Number(annotation.pageNumber);
    const totalPages = getReaderPageCount();

    if (
      !Number.isInteger(pageNumber) ||
      pageNumber < 1 ||
      pageNumber > totalPages
    ) {
      toast("No se pudo localizar la página marcada.");
      return;
    }

    state.readerPage = pageNumber - 1;

  } else {
    state.studySelection = {
      bookId: String(state.currentBook?.id || ""),
      chapter: chapterIndex,
      paragraphIndex: Number(annotation.paragraphIndex),
      startOffset: Number(annotation.startOffset),
      endOffset: Number(annotation.endOffset),
      selectedText: annotation.selectedText || ""
    };

    state.studySelectionColor =
      annotation.color || "#ffe66d";

    const fragments = state.readerPageFragments || [];

    const targetPage = fragments.findIndex(pageFragments =>
      pageFragments.some(fragment =>
        Number(fragment.paragraphIndex) ===
          Number(annotation.paragraphIndex) &&
        Number(fragment.endOffset) >
          Number(annotation.startOffset) &&
        Number(fragment.startOffset) <
          Number(annotation.endOffset)
      )
    );

    if (targetPage === -1) {
      toast("No se pudo localizar el fragmento.");
      return;
    }

    state.readerPage = targetPage;
  }

  displayReaderSpread();
  queueProgressSave();
});



/* ========================================
   ELIMINAR ANOTACIÓN INDIVIDUAL
======================================== */

bindEvent("#studyAnnotationsContent", "click", async event => {
  const button = event.target.closest(".delete-annotation");

  if (!button) return;

  const index = Number(button.dataset.annotationIndex);
  const annotation = state.studyAnnotations?.[index];

  if (!annotation) return;

  const confirmed = confirm(
    "¿Seguro que deseas eliminar esta anotación?"
  );

  if (!confirmed) return;

  try {
    const isPrivate = state.currentBook?.isPrivate === true;

    const endpoint =
      `/api/annotations/${encodeURIComponent(annotation.id)}` +
      (isPrivate ? "?private=1" : "");

    await api(endpoint, {
      method: "DELETE"
    });

    state.studyAnnotations = state.studyAnnotations.filter(
      item => item.id !== annotation.id
    );

    if (
      state.studySelection &&
      state.studySelection.bookId === String(state.currentBook?.id || "") &&
      state.studySelection.chapter === Number(annotation.chapter) &&
      state.studySelection.paragraphIndex === Number(annotation.paragraphIndex) &&
      state.studySelection.startOffset === Number(annotation.startOffset) &&
      state.studySelection.endOffset === Number(annotation.endOffset)
    ) {
      state.studySelection = null;
    }

    renderChapter(getReadingPosition());

    $("#viewStudyNotes").click();

    toast("Anotación eliminada correctamente.");

  } catch (error) {
    console.error("Error al eliminar anotación:", error);
    toast("No se pudo eliminar la anotación: " + error.message);
  }
});


/* TRADUCCIÓN */

bindEvent("#translateButton", "click", () => {
  if (state.showingTranslation) {
    toggleChapterTranslation();
  } else {
    translateCurrentChapter();
  }
});

/* ========================================
   ESCAPAR TEXTO HTML
======================================== */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };

    return entities[character];
  });
}

/* ========================================
   AÑO DEL PIE DE PÁGINA
======================================== */

const yearElement = $("#year");

if (yearElement) {
  yearElement.textContent = new Date().getFullYear();
}

/* ========================================
   INICIALIZACIÓN
======================================== */

// enableChapterStripDragging();

(async function init() {
  await Promise.all([
    loadBooks(),
    refreshUser()
  ]);
})();



