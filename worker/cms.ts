const cmsJsonHeaders = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

type CmsOptionInput = {
  nameEs: string;
  nameEn: string;
  priceDeltaCents: number;
};

type CmsOptionGroupInput = {
  nameEs: string;
  nameEn: string;
  required: boolean;
  options: CmsOptionInput[];
};

type CmsDishInput = {
  categoryId: string;
  slug: string;
  nameEs: string;
  nameEn: string;
  descriptionEs: string;
  descriptionEn: string;
  priceCents: number;
  prepTimeMinutes: number;
  emoji: string;
  badgeEs: string;
  badgeEn: string;
  imageKey: string | null;
  isActive: boolean;
  optionGroups: CmsOptionGroupInput[];
};

type CmsDishRow = Record<string, string | number | null> & { id: string };
type CmsGroupRow = Record<string, string | number | null> & { id: string; dish_id: string };
type CmsOptionRow = Record<string, string | number | null> & { id: string; group_id: string };

function validDate(value: string | null): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

async function loadAdminAnalytics(env: Env, startDate: string, endDate: string): Promise<Record<string, unknown>> {
  const [summary, orderSummary, dishes, grades, weekdays, daily, banks] = await Promise.all([
    env.DB.prepare(
      `SELECT COUNT(*) AS payment_count,
              COALESCE(SUM(CASE WHEN pb.status = 'approved' THEN 1 ELSE 0 END), 0) AS approved_payment_count,
              COALESCE(SUM(CASE WHEN pb.status = 'approved' THEN pb.subtotal_cents ELSE 0 END), 0) AS sales_cents,
              COALESCE(SUM(CASE WHEN pb.status = 'approved' THEN pb.amount_due_cents ELSE 0 END), 0) AS cash_collected_cents,
              COALESCE(SUM(CASE WHEN pb.status = 'approved' THEN pb.credit_applied_cents ELSE 0 END), 0) AS credit_used_cents,
              COALESCE(SUM(CASE WHEN pb.status IN ('pending', 'under_review', 'amount_mismatch') THEN pb.amount_due_cents ELSE 0 END), 0) AS pending_cents
       FROM payment_batches pb
       WHERE date(pb.created_at, '-6 hours') BETWEEN ? AND ?`,
    ).bind(startDate, endDate).first(),
    env.DB.prepare(
      `SELECT COUNT(DISTINCT o.id) AS approved_order_count
       FROM payment_batches pb
       JOIN payment_batch_orders pbo ON pbo.payment_batch_id = pb.id
       JOIN orders o ON o.id = pbo.order_id
       WHERE pb.status = 'approved' AND o.status != 'cancelled'
         AND date(pb.created_at, '-6 hours') BETWEEN ? AND ?`,
    ).bind(startDate, endDate).first(),
    env.DB.prepare(
      `SELECT oi.dish_name_snapshot AS label, SUM(oi.quantity) AS quantity,
              SUM(oi.unit_price_cents * oi.quantity) AS revenue_cents
       FROM payment_batches pb
       JOIN payment_batch_orders pbo ON pbo.payment_batch_id = pb.id
       JOIN orders o ON o.id = pbo.order_id
       JOIN order_items oi ON oi.order_id = o.id
       WHERE pb.status = 'approved' AND date(pb.created_at, '-6 hours') BETWEEN ? AND ?
         AND o.status != 'cancelled'
       GROUP BY oi.dish_name_snapshot ORDER BY quantity DESC, revenue_cents DESC LIMIT 8`,
    ).bind(startDate, endDate).all(),
    env.DB.prepare(
      `SELECT c.grade AS label, COUNT(DISTINCT o.id) AS orders, SUM(o.total_cents) AS revenue_cents
       FROM payment_batches pb
       JOIN payment_batch_orders pbo ON pbo.payment_batch_id = pb.id
       JOIN orders o ON o.id = pbo.order_id
       JOIN students s ON s.id = o.student_id
       LEFT JOIN classrooms c ON c.id = s.classroom_id
       WHERE pb.status = 'approved' AND date(pb.created_at, '-6 hours') BETWEEN ? AND ?
         AND o.status != 'cancelled'
       GROUP BY c.grade ORDER BY orders DESC, revenue_cents DESC LIMIT 8`,
    ).bind(startDate, endDate).all(),
    env.DB.prepare(
      `SELECT CASE strftime('%w', md.service_date)
                WHEN '0' THEN 'Domingo' WHEN '1' THEN 'Lunes' WHEN '2' THEN 'Martes'
                WHEN '3' THEN 'Miércoles' WHEN '4' THEN 'Jueves' WHEN '5' THEN 'Viernes' ELSE 'Sábado'
              END AS label,
              COUNT(DISTINCT o.id) AS orders, SUM(o.total_cents) AS revenue_cents,
              CAST(strftime('%w', md.service_date) AS INTEGER) AS weekday_number
       FROM payment_batches pb
       JOIN payment_batch_orders pbo ON pbo.payment_batch_id = pb.id
       JOIN orders o ON o.id = pbo.order_id
       JOIN menu_days md ON md.id = o.menu_day_id
       WHERE pb.status = 'approved' AND date(pb.created_at, '-6 hours') BETWEEN ? AND ?
         AND o.status != 'cancelled'
       GROUP BY weekday_number ORDER BY orders DESC, revenue_cents DESC`,
    ).bind(startDate, endDate).all(),
    env.DB.prepare(
      `SELECT date(pb.created_at, '-6 hours') AS date,
              SUM(CASE WHEN pb.status = 'approved' THEN pb.subtotal_cents ELSE 0 END) AS sales_cents,
              SUM(CASE WHEN pb.status = 'approved' THEN 1 ELSE 0 END) AS approved_payments
       FROM payment_batches pb
       WHERE date(pb.created_at, '-6 hours') BETWEEN ? AND ?
       GROUP BY date(pb.created_at, '-6 hours') ORDER BY date(pb.created_at, '-6 hours')`,
    ).bind(startDate, endDate).all(),
    env.DB.prepare(
      `SELECT COALESCE(ba.id, 'unassigned') AS id,
              COALESCE(ba.label, 'Banco sin asignar') AS label,
              COALESCE(ba.bank_name, 'Sin asignar') AS bank_name,
              COUNT(*) AS payment_count,
              COALESCE(SUM(pb.amount_due_cents), 0) AS amount_cents
       FROM payment_batches pb
       LEFT JOIN bank_accounts ba ON ba.id = pb.bank_account_id
       WHERE pb.status = 'approved' AND pb.payment_method IN ('bank_transfer', 'credit_transfer')
         AND date(pb.created_at, '-6 hours') BETWEEN ? AND ?
       GROUP BY COALESCE(ba.id, 'unassigned'), COALESCE(ba.label, 'Banco sin asignar'), COALESCE(ba.bank_name, 'Sin asignar')
       ORDER BY amount_cents DESC, label COLLATE NOCASE`,
    ).bind(startDate, endDate).all(),
  ]);
  return {
    range: { startDate, endDate },
    summary: { ...(summary ?? {}), ...(orderSummary ?? {}) },
    topDishes: dishes.results,
    topGrades: grades.results,
    weekdays: weekdays.results,
    daily: daily.results,
    byBank: banks.results,
  };
}

function cmsJson(data: unknown, init?: ResponseInit): Response {
  return Response.json(data, { ...init, headers: { ...cmsJsonHeaders, ...init?.headers } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized && normalized.length <= max ? normalized : null;
}

/** Mirrors worker/index.ts's notification-preference default: missing/invalid prefs means
 *  "everything on", so existing guardians keep today's behavior until they opt out. */
async function supportResponseChannels(env: Env, userId: string): Promise<{ email: boolean; push: boolean }> {
  const row = await env.DB.prepare("SELECT notification_prefs_json FROM app_users WHERE id = ? LIMIT 1")
    .bind(userId).first<{ notification_prefs_json: string | null }>();
  if (!row?.notification_prefs_json) return { email: true, push: true };
  try {
    const prefs = JSON.parse(row.notification_prefs_json) as Partial<{ supportEmail: boolean; supportPush: boolean }>;
    return { email: prefs.supportEmail !== false, push: prefs.supportPush !== false };
  } catch {
    return { email: true, push: true };
  }
}

function optionalText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return "";
  const normalized = value.trim();
  return normalized.length <= max ? normalized : null;
}

function normalizeSlug(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-HN")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

function parseCmsDish(value: unknown): CmsDishInput | null {
  if (!isRecord(value)) return null;
  const nameEs = requiredText(value.nameEs, 120);
  const nameEn = requiredText(value.nameEn, 120);
  const descriptionEs = requiredText(value.descriptionEs, 600);
  const descriptionEn = requiredText(value.descriptionEn, 600);
  const categoryId = requiredText(value.categoryId, 80);
  const emoji = optionalText(value.emoji, 12);
  const badgeEs = optionalText(value.badgeEs, 80);
  const badgeEn = optionalText(value.badgeEn, 80);
  const requestedSlug = typeof value.slug === "string" ? value.slug : nameEs ?? "";
  const slug = normalizeSlug(requestedSlug);
  if (!nameEs || !nameEn || !descriptionEs || !descriptionEn || !categoryId || emoji === null ||
      badgeEs === null || badgeEn === null || !slug || typeof value.priceCents !== "number" ||
      !Number.isInteger(value.priceCents) || value.priceCents < 0 || value.priceCents > 1_000_000 ||
      typeof value.prepTimeMinutes !== "number" || !Number.isInteger(value.prepTimeMinutes) ||
      value.prepTimeMinutes < 1 || value.prepTimeMinutes > 180 ||
      typeof value.isActive !== "boolean" || !Array.isArray(value.optionGroups) || value.optionGroups.length > 10 ||
      (value.imageKey !== null && typeof value.imageKey !== "string")) return null;

  const optionGroups: CmsOptionGroupInput[] = [];
  for (const candidate of value.optionGroups) {
    if (!isRecord(candidate) || typeof candidate.required !== "boolean" || !Array.isArray(candidate.options) ||
        candidate.options.length < 1 || candidate.options.length > 20) return null;
    const groupNameEs = requiredText(candidate.nameEs, 100);
    const groupNameEn = requiredText(candidate.nameEn, 100);
    if (!groupNameEs || !groupNameEn) return null;
    const options: CmsOptionInput[] = [];
    for (const option of candidate.options) {
      if (!isRecord(option)) return null;
      const optionNameEs = requiredText(option.nameEs, 100);
      const optionNameEn = requiredText(option.nameEn, 100);
      if (!optionNameEs || !optionNameEn || typeof option.priceDeltaCents !== "number" ||
          !Number.isInteger(option.priceDeltaCents) || option.priceDeltaCents < 0 || option.priceDeltaCents > 100_000) return null;
      options.push({ nameEs: optionNameEs, nameEn: optionNameEn, priceDeltaCents: option.priceDeltaCents });
    }
    optionGroups.push({ nameEs: groupNameEs, nameEn: groupNameEn, required: candidate.required, options });
  }

  return {
    categoryId, slug, nameEs, nameEn, descriptionEs, descriptionEn, priceCents: value.priceCents,
    prepTimeMinutes: value.prepTimeMinutes,
    emoji: emoji || "🍽️", badgeEs, badgeEn,
    imageKey: typeof value.imageKey === "string" && value.imageKey ? value.imageKey : null,
    isActive: value.isActive, optionGroups,
  };
}

async function boundedJson(request: Request): Promise<unknown> {
  const size = Number(request.headers.get("content-length") ?? "0");
  if (size > 512_000) throw new Error("request_too_large");
  return request.json<unknown>();
}

async function loadCms(env: Env, startDate: string): Promise<Record<string, unknown>> {
  const [categories, dishResult, groupResult, optionResult, windows, calendar] = await Promise.all([
    env.DB.prepare("SELECT id, slug, name_es, name_en, sort_order, is_active FROM categories ORDER BY sort_order, name_es").all(),
    env.DB.prepare(
      `SELECT d.id, d.category_id, d.slug, d.name_es, d.name_en, d.description_es, d.description_en,
              d.price_cents, d.prep_time_minutes, d.image_key, d.emoji, d.badge_es, d.badge_en, d.is_active,
              c.name_es AS category_es, c.name_en AS category_en
       FROM dishes d JOIN categories c ON c.id = d.category_id
       ORDER BY c.sort_order, d.name_es`,
    ).all<CmsDishRow>(),
    env.DB.prepare(
      `SELECT id, dish_id, name_es, name_en, min_select, max_select, sort_order, is_active
       FROM dish_option_groups ORDER BY dish_id, sort_order`,
    ).all<CmsGroupRow>(),
    env.DB.prepare(
      `SELECT id, group_id, name_es, name_en, price_delta_cents, sort_order, is_active
       FROM dish_options ORDER BY group_id, sort_order`,
    ).all<CmsOptionRow>(),
    env.DB.prepare(
      `SELECT id, service_type, label_es, label_en, delivery_time, cutoff_time, is_active
       FROM service_windows WHERE school_id = 'school_eis' ORDER BY delivery_time`,
    ).all(),
    env.DB.prepare(
      `SELECT md.id, md.service_date, md.status, sw.service_type,
              COALESCE(swe.delivery_time, sw.delivery_time) AS delivery_time,
              COALESCE(swe.cutoff_time, sw.cutoff_time) AS cutoff_time,
              swe.capacity, swe.message_es, swe.message_en,
              GROUP_CONCAT(mi.dish_id, '||') AS dish_ids
       FROM menu_days md
       JOIN service_windows sw ON sw.id = md.service_window_id
       LEFT JOIN service_window_exceptions swe ON swe.service_window_id = sw.id AND swe.service_date = md.service_date
       LEFT JOIN menu_items mi ON mi.menu_day_id = md.id
       WHERE md.school_id = 'school_eis' AND md.service_date >= ?
       GROUP BY md.id ORDER BY md.service_date, sw.delivery_time LIMIT 90`,
    ).bind(startDate).all(),
  ]);

  const optionsByGroup = Map.groupBy(optionResult.results, (option) => String(option.group_id));
  const groupsByDish = Map.groupBy(groupResult.results.map((group) => ({
    ...group,
    options: optionsByGroup.get(String(group.id)) ?? [],
  })), (group) => String(group.dish_id));

  return {
    categories: categories.results,
    dishes: dishResult.results.map((dish) => ({ ...dish, option_groups: groupsByDish.get(String(dish.id)) ?? [] })),
    serviceWindows: windows.results,
    calendar: calendar.results.map((day) => ({
      ...day,
      dish_ids: typeof day.dish_ids === "string" && day.dish_ids ? day.dish_ids.split("||") : [],
    })),
  };
}

async function writeDish(env: Env, actorUserId: string, dishId: string, input: CmsDishInput, isNew: boolean): Promise<void> {
  const category = await env.DB.prepare("SELECT id FROM categories WHERE id = ? LIMIT 1").bind(input.categoryId).first();
  if (!category) throw new Error("category_not_found");
  const statements: D1PreparedStatement[] = [];
  if (isNew) {
    statements.push(env.DB.prepare(
      `INSERT INTO dishes (id, category_id, slug, name_es, name_en, description_es, description_en,
        price_cents, prep_time_minutes, image_key, emoji, badge_es, badge_en, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(dishId, input.categoryId, input.slug, input.nameEs, input.nameEn, input.descriptionEs,
      input.descriptionEn, input.priceCents, input.prepTimeMinutes, input.imageKey, input.emoji, input.badgeEs || null,
      input.badgeEn || null, input.isActive ? 1 : 0));
  } else {
    statements.push(env.DB.prepare(
      `UPDATE dishes SET category_id = ?, slug = ?, name_es = ?, name_en = ?, description_es = ?,
       description_en = ?, price_cents = ?, prep_time_minutes = ?, image_key = ?, emoji = ?, badge_es = ?, badge_en = ?,
       is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    ).bind(input.categoryId, input.slug, input.nameEs, input.nameEn, input.descriptionEs,
      input.descriptionEn, input.priceCents, input.prepTimeMinutes, input.imageKey, input.emoji, input.badgeEs || null,
      input.badgeEn || null, input.isActive ? 1 : 0, dishId));
    statements.push(env.DB.prepare("DELETE FROM dish_option_groups WHERE dish_id = ?").bind(dishId));
  }

  input.optionGroups.forEach((group, groupIndex) => {
    const groupId = crypto.randomUUID();
    statements.push(env.DB.prepare(
      `INSERT INTO dish_option_groups (id, dish_id, name_es, name_en, min_select, max_select, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, 1, ?, 1)`,
    ).bind(groupId, dishId, group.nameEs, group.nameEn, group.required ? 1 : 0, (groupIndex + 1) * 10));
    group.options.forEach((option, optionIndex) => {
      statements.push(env.DB.prepare(
        `INSERT INTO dish_options (id, group_id, name_es, name_en, price_delta_cents, sort_order, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)`,
      ).bind(crypto.randomUUID(), groupId, option.nameEs, option.nameEn, option.priceDeltaCents, (optionIndex + 1) * 10));
    });
  });
  statements.push(env.DB.prepare(
    "INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, ?, 'dish', ?)",
  ).bind(crypto.randomUUID(), actorUserId, isNew ? "dish.created" : "dish.updated", dishId));
  await env.DB.batch(statements);
}

/** Aggregates active order_items by dish for one service day, so Admin knows exactly how much
 *  of each dish to prepare — independent of the per-order views KDS and the order list already show. */
async function loadPrepSummary(env: Env, requestedDate: string | null): Promise<Record<string, unknown>> {
  const availableDates = await env.DB.prepare(
    `SELECT DISTINCT md.service_date AS date
     FROM orders o JOIN menu_days md ON md.id = o.menu_day_id
     WHERE o.status != 'cancelled' AND md.service_date >= date('now', '-6 hours')
     ORDER BY md.service_date LIMIT 14`,
  ).all<{ date: string }>();
  const dates = availableDates.results.map((row) => row.date);
  const date = requestedDate && dates.includes(requestedDate) ? requestedDate : (dates[0] ?? null);
  if (!date) return { date: null, availableDates: dates, windows: [] };

  const [windows, rows] = await Promise.all([
    env.DB.prepare(
      `SELECT sw.service_type, sw.label_es, sw.delivery_time, COUNT(DISTINCT o.id) AS total_orders
       FROM orders o
       JOIN menu_days md ON md.id = o.menu_day_id
       JOIN service_windows sw ON sw.id = md.service_window_id
       WHERE md.service_date = ? AND o.status != 'cancelled'
       GROUP BY sw.service_type, sw.label_es, sw.delivery_time
       ORDER BY sw.delivery_time`,
    ).bind(date).all<{ service_type: string; label_es: string; delivery_time: string; total_orders: number }>(),
    env.DB.prepare(
      `SELECT sw.service_type, oi.dish_id, oi.dish_name_snapshot AS dish_name,
              COALESCE(oi.options_snapshot_json, '{}') AS options_json,
              (SELECT GROUP_CONCAT(opt.name_es, ', ') FROM json_each(oi.options_snapshot_json) selected
                 JOIN dish_options opt ON opt.id = selected.value) AS options_label,
              SUM(oi.quantity) AS total_quantity,
              COUNT(DISTINCT o.id) AS order_count,
              GROUP_CONCAT(CASE WHEN TRIM(COALESCE(oi.item_notes, '')) <> '' THEN TRIM(oi.item_notes) END, '|||') AS notes
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN menu_days md ON md.id = o.menu_day_id
       JOIN service_windows sw ON sw.id = md.service_window_id
       WHERE md.service_date = ? AND o.status != 'cancelled'
       GROUP BY sw.service_type, oi.dish_id, options_json
       ORDER BY sw.service_type, dish_name`,
    ).bind(date).all<{
      service_type: string; dish_id: string; dish_name: string; options_label: string | null;
      total_quantity: number; order_count: number; notes: string | null;
    }>(),
  ]);

  return {
    date,
    availableDates: dates,
    windows: windows.results.map((window) => ({
      serviceType: window.service_type,
      label: window.label_es,
      deliveryTime: window.delivery_time,
      totalOrders: window.total_orders,
      rows: rows.results.filter((row) => row.service_type === window.service_type).map((row) => ({
        dishId: row.dish_id,
        dishName: row.dish_name,
        optionsLabel: row.options_label,
        totalQuantity: row.total_quantity,
        orderCount: row.order_count,
        notes: row.notes ? [...new Set(row.notes.split("|||"))] : [],
      })),
    })),
  };
}

export async function handleCmsApi(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/demo/admin/")) return null;
  if (env.DEMO_MODE !== "true") return cmsJson({ error: "Demo mode disabled" }, { status: 404 });
  const authorization = await authorizeRequest(request, env, url, ["admin"], "user_admin_dachavarriam");
  if (authorization.response || !authorization.actor) return authorization.response;
  const actor = authorization.actor;
  const actorUserId = actor.userId;

  if (request.method === "GET" && url.pathname === "/api/demo/admin/cms") {
    const start = url.searchParams.get("start") ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return cmsJson({ error: "Invalid start date" }, { status: 400 });
    return cmsJson(await loadCms(env, start));
  }

  if (request.method === "GET" && url.pathname === "/api/demo/admin/analytics") {
    const today = new Date().toISOString().slice(0, 10);
    const start = url.searchParams.get("start") ?? `${today.slice(0, 8)}01`;
    const end = url.searchParams.get("end") ?? today;
    if (!validDate(start) || !validDate(end) || start > end) {
      return cmsJson({ error: "Rango de fechas inválido" }, { status: 400 });
    }
    return cmsJson(await loadAdminAnalytics(env, start, end));
  }

  if (request.method === "GET" && url.pathname === "/api/demo/admin/prep-summary") {
    const requestedDate = url.searchParams.get("date");
    if (requestedDate && !validDate(requestedDate)) return cmsJson({ error: "Fecha inválida" }, { status: 400 });
    return cmsJson(await loadPrepSummary(env, requestedDate));
  }

  const receiptMatch = url.pathname.match(/^\/api\/demo\/admin\/payments\/([^/]+)\/receipt$/);
  if (request.method === "GET" && receiptMatch) {
    const payment = await env.DB.prepare(
      `SELECT receipt_object_key, receipt_original_name, receipt_content_type FROM payment_batches WHERE id = ? AND receipt_object_key IS NOT NULL
       UNION ALL
       SELECT pb.receipt_object_key, pb.receipt_original_name, pb.receipt_content_type
       FROM payment_batch_orders pbo JOIN payment_batches pb ON pb.id = pbo.payment_batch_id
       WHERE pbo.order_id = ? AND pb.receipt_object_key IS NOT NULL
       UNION ALL
       SELECT receipt_object_key, receipt_original_name, receipt_content_type
       FROM payment_transfers WHERE order_id = ? AND receipt_object_key IS NOT NULL LIMIT 1`,
    ).bind(receiptMatch[1], receiptMatch[1], receiptMatch[1]).first<{
      receipt_object_key: string;
      receipt_original_name: string | null;
      receipt_content_type: string | null;
    }>();
    if (!payment) return cmsJson({ error: "Comprobante no encontrado" }, { status: 404 });
    const object = await env.PAYMENT_RECEIPTS.get(payment.receipt_object_key);
    if (!object) return cmsJson({ error: "Comprobante no encontrado" }, { status: 404 });
    await env.DB.prepare("INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, 'payment_receipt.viewed', 'payment_batch', ?)")
      .bind(crypto.randomUUID(), actorUserId, receiptMatch[1]).run();
    const safeName = (payment.receipt_original_name ?? "comprobante").replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 120);
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Content-Type": payment.receipt_content_type ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
    return new Response(object.body, { headers });
  }

  if (request.method === "GET" && url.pathname === "/api/demo/admin/payment-settings") {
    const accounts = await env.DB.prepare(
      "SELECT id, label, bank_name, account_holder, account_number, account_type, instructions, is_active, sort_order, updated_at FROM bank_accounts ORDER BY is_active DESC, sort_order, bank_name",
    ).all();
    return cmsJson({ accounts: accounts.results });
  }

  if (request.method === "POST" && url.pathname === "/api/demo/admin/payment-settings") {
    const freshAuthResponse = requireFreshAuth(actor);
    if (freshAuthResponse) return freshAuthResponse;
    const body = await boundedJson(request);
    if (!isRecord(body)) return cmsJson({ error: "Configuración inválida" }, { status: 400 });
    const label = requiredText(body.label, 100);
    const bankName = requiredText(body.bankName, 100);
    const accountHolder = requiredText(body.accountHolder, 120);
    const accountNumber = requiredText(body.accountNumber, 100);
    const accountType = requiredText(body.accountType, 100);
    const instructions = typeof body.instructions === "string" ? body.instructions.trim().slice(0, 240) : "";
    if (!label || !bankName || !accountHolder || !accountNumber || !accountType) return cmsJson({ error: "Completa todos los campos bancarios" }, { status: 400 });
    const id = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO bank_accounts (id, label, bank_name, account_holder, account_number, account_type, instructions, updated_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, label, bankName, accountHolder, accountNumber, accountType, instructions || null, actorUserId),
      env.DB.prepare(
        "INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, 'bank_account.created', 'bank_account', ?)",
      ).bind(crypto.randomUUID(), actorUserId, id),
    ]);
    return cmsJson({ ok: true, id }, { status: 201 });
  }

  const bankMatch = url.pathname.match(/^\/api\/demo\/admin\/payment-settings\/([^/]+)$/);
  if (request.method === "PATCH" && bankMatch) {
    const freshAuthResponse = requireFreshAuth(actor);
    if (freshAuthResponse) return freshAuthResponse;
    const body = await boundedJson(request);
    if (!isRecord(body)) return cmsJson({ error: "Configuración inválida" }, { status: 400 });
    const label = requiredText(body.label, 100); const bankName = requiredText(body.bankName, 100);
    const accountHolder = requiredText(body.accountHolder, 120); const accountNumber = requiredText(body.accountNumber, 100);
    const accountType = requiredText(body.accountType, 100); const instructions = typeof body.instructions === "string" ? body.instructions.trim().slice(0, 240) : "";
    if (!label || !bankName || !accountHolder || !accountNumber || !accountType || typeof body.isActive !== "boolean") return cmsJson({ error: "Completa todos los campos bancarios" }, { status: 400 });
    await env.DB.batch([
      env.DB.prepare(`UPDATE bank_accounts SET label = ?, bank_name = ?, account_holder = ?, account_number = ?, account_type = ?, instructions = ?, is_active = ?, updated_by_user_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .bind(label, bankName, accountHolder, accountNumber, accountType, instructions || null, body.isActive ? 1 : 0, actorUserId, bankMatch[1]),
      env.DB.prepare("INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, 'bank_account.updated', 'bank_account', ?)")
        .bind(crypto.randomUUID(), actorUserId, bankMatch[1]),
    ]);
    return cmsJson({ ok: true });
  }

  if (request.method === "GET" && url.pathname === "/api/demo/admin/customers") {
    const customers = await env.DB.prepare(
      `SELECT u.id, u.display_name, u.email, u.status, COALESCE(SUM(cl.amount_cents), 0) AS credit_balance_cents
       FROM app_users u
       JOIN user_roles ur ON ur.user_id = u.id AND ur.role = 'customer'
       LEFT JOIN credit_ledger cl ON cl.user_id = u.id
       GROUP BY u.id
       ORDER BY u.display_name COLLATE NOCASE, u.email COLLATE NOCASE
       LIMIT 250`,
    ).all();
    await env.DB.prepare("INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, 'customer_list.viewed', 'customer_list', 'all')")
      .bind(crypto.randomUUID(), actorUserId).run();
    return cmsJson({ customers: customers.results });
  }

  if (request.method === "GET" && url.pathname === "/api/demo/admin/staff") {
    const staff = await env.DB.prepare(
      `SELECT u.id, u.display_name, u.email, u.status, GROUP_CONCAT(ur.role, ',') AS roles
       FROM app_users u JOIN user_roles ur ON ur.user_id = u.id
       WHERE ur.role IN ('admin', 'kitchen', 'delivery')
       GROUP BY u.id ORDER BY u.display_name COLLATE NOCASE`,
    ).all();
    return cmsJson({ staff: staff.results });
  }

  if (request.method === "POST" && url.pathname === "/api/demo/admin/staff-invitations") {
    const body = await boundedJson(request);
    if (!isRecord(body) || typeof body.email !== "string" || typeof body.displayName !== "string" ||
        !["admin", "kitchen", "delivery"].includes(String(body.role))) {
      return cmsJson({ error: "Invitación inválida" }, { status: 400 });
    }
    const email = body.email.trim().toLocaleLowerCase("en-US");
    const displayName = body.displayName.trim();
    const role = String(body.role);
    if (role === "admin" || role === "kitchen") {
      const freshAuthResponse = requireFreshAuth(actor);
      if (freshAuthResponse) return freshAuthResponse;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || displayName.length < 2 || displayName.length > 120) {
      return cmsJson({ error: "Completa un nombre y correo válidos" }, { status: 400 });
    }
    const existing = await env.DB.prepare("SELECT id FROM app_users WHERE email = ? COLLATE NOCASE LIMIT 1")
      .bind(email).first<{ id: string }>();
    const staffUserId = existing?.id ?? crypto.randomUUID();
    const invitationId = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [];
    if (!existing) statements.push(env.DB.prepare(
      "INSERT INTO app_users (id, email, display_name, locale, status) VALUES (?, ?, ?, 'es-HN', 'invited')",
    ).bind(staffUserId, email, displayName));
    statements.push(
      env.DB.prepare("INSERT OR IGNORE INTO user_roles (user_id, role, school_id) VALUES (?, ?, 'school_eis')")
        .bind(staffUserId, role),
      env.DB.prepare(
        `INSERT INTO staff_invitations (id, email, role, school_id, invited_by_user_id, expires_at)
         VALUES (?, ?, ?, 'school_eis', ?, datetime('now', '+14 days'))
         ON CONFLICT(email, role, school_id) DO UPDATE SET status = 'pending', invited_by_user_id = excluded.invited_by_user_id,
         expires_at = excluded.expires_at, accepted_by_user_id = NULL, accepted_at = NULL`,
      ).bind(invitationId, email, role, actorUserId),
      env.DB.prepare(
        "INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id, metadata_json) VALUES (?, ?, 'staff.invited', 'app_user', ?, ?)",
      ).bind(crypto.randomUUID(), actorUserId, staffUserId, JSON.stringify({ email, role })),
    );
    await env.DB.batch(statements);
    return cmsJson({ id: invitationId, userId: staffUserId, status: "pending" }, { status: 201 });
  }

  if (request.method === "GET" && url.pathname === "/api/demo/admin/delivery-confirmations") {
    const confirmations = await env.DB.prepare(
      `SELECT dc.id, dc.created_at, u.display_name AS delivered_by, o.order_number,
              s.first_name || ' ' || s.last_name AS student_name
       FROM delivery_confirmations dc
       JOIN app_users u ON u.id = dc.delivered_by_user_id
       JOIN orders o ON o.id = dc.order_id
       JOIN students s ON s.id = o.student_id
       ORDER BY dc.created_at DESC LIMIT 50`,
    ).all();
    return cmsJson({ confirmations: confirmations.results });
  }

  const deliveryPhotoMatch = url.pathname.match(/^\/api\/demo\/admin\/delivery-confirmations\/([^/]+)\/photo$/);
  if (request.method === "GET" && deliveryPhotoMatch) {
    const confirmation = await env.DB.prepare(
      "SELECT photo_object_key, photo_content_type FROM delivery_confirmations WHERE id = ? LIMIT 1",
    ).bind(deliveryPhotoMatch[1]).first<{ photo_object_key: string; photo_content_type: string }>();
    if (!confirmation) return cmsJson({ error: "Evidencia no encontrada" }, { status: 404 });
    const object = await env.PAYMENT_RECEIPTS.get(confirmation.photo_object_key);
    if (!object) return cmsJson({ error: "Evidencia no encontrada" }, { status: 404 });
    await env.DB.prepare("INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, 'delivery_photo.viewed', 'delivery_confirmation', ?)")
      .bind(crypto.randomUUID(), actorUserId, deliveryPhotoMatch[1]).run();
    return new Response(object.body, {
      headers: { "Cache-Control": "private, no-store", "Content-Type": confirmation.photo_content_type, "X-Content-Type-Options": "nosniff" },
    });
  }

  if (request.method === "GET" && url.pathname === "/api/demo/admin/audit-log") {
    const entries = await env.DB.prepare(
      `SELECT al.id, al.action, al.entity_type, al.entity_id, al.created_at,
              u.display_name AS actor_name, u.email AS actor_email
       FROM audit_log al LEFT JOIN app_users u ON u.id = al.actor_user_id
       ORDER BY al.created_at DESC LIMIT 150`,
    ).all();
    return cmsJson({ entries: entries.results });
  }

  if (request.method === "POST" && url.pathname === "/api/demo/admin/credits") {
    const body = await boundedJson(request);
    if (!isRecord(body) || typeof body.amountCents !== "number" || !Number.isInteger(body.amountCents) ||
        body.amountCents < 1 || body.amountCents > 5_000_000 || typeof body.reason !== "string" ||
        body.reason.trim().length < 3 || body.reason.length > 240 || typeof body.userId !== "string") {
      return cmsJson({ error: "Monto o motivo inválido" }, { status: 400 });
    }
    const customer = await env.DB.prepare(
      "SELECT u.id FROM app_users u JOIN user_roles ur ON ur.user_id = u.id WHERE u.id = ? AND ur.role = 'customer' LIMIT 1",
    ).bind(body.userId).first<{ id: string }>();
    if (!customer) return cmsJson({ error: "Cliente no encontrado" }, { status: 404 });
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO credit_ledger (id, user_id, amount_cents, entry_type, reason, created_by_user_id)
       VALUES (?, ?, ?, 'admin_grant', ?, ?)`,
    ).bind(id, customer.id, body.amountCents, body.reason.trim(), actorUserId).run();
    return cmsJson({ id }, { status: 201 });
  }

  const batchReviewMatch = url.pathname.match(/^\/api\/demo\/admin\/payment-batches\/([^/]+)$/);
  if (request.method === "PATCH" && batchReviewMatch) {
    const freshAuthResponse = requireFreshAuth(actor);
    if (freshAuthResponse) return freshAuthResponse;
    const body = await boundedJson(request);
    if (!isRecord(body) || !["approved", "rejected", "amount_mismatch"].includes(String(body.status))) {
      return cmsJson({ error: "Estado inválido" }, { status: 400 });
    }
    const reviewNote = optionalText(body.reviewNote, 500);
    if (reviewNote === null || (body.status === "rejected" && reviewNote.length < 5)) {
      return cmsJson({ error: "Indica el motivo del rechazo" }, { status: 400 });
    }
    const payment = await env.DB.prepare(
      `SELECT pb.id, pb.guardian_user_id, pb.status, pb.amount_due_cents, pb.receipt_object_key, u.email
       FROM payment_batches pb JOIN app_users u ON u.id = pb.guardian_user_id WHERE pb.id = ? LIMIT 1`,
    ).bind(batchReviewMatch[1]).first<{ id: string; guardian_user_id: string; status: string; amount_due_cents: number; receipt_object_key: string | null; email: string }>();
    if (!payment) return cmsJson({ error: "Pago no encontrado" }, { status: 404 });
    if (["approved", "cancelled", "expired", "refunded"].includes(payment.status)) {
      return cmsJson({ error: "Este pago ya no se puede conciliar" }, { status: 409 });
    }
    if (!payment.receipt_object_key && body.status !== "approved") {
      return cmsJson({ error: "No hay comprobante para revisar" }, { status: 409 });
    }
    if (body.status === "amount_mismatch") {
      if (typeof body.receivedCents !== "number" || !Number.isInteger(body.receivedCents) || body.receivedCents < 0 || body.receivedCents === payment.amount_due_cents) {
        return cmsJson({ error: "Indica el monto recibido correcto" }, { status: 400 });
      }
      await env.DB.batch([
        env.DB.prepare("UPDATE payment_batches SET status = 'amount_mismatch', review_note = ?, reviewed_by_user_id = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(reviewNote || "El monto recibido no coincide con el pedido", actorUserId, payment.id),
        env.DB.prepare(
          `INSERT INTO payment_issues (id, payment_batch_id, expected_cents, received_cents, difference_cents)
           VALUES (?, ?, ?, ?, ?)`,
        ).bind(crypto.randomUUID(), payment.id, payment.amount_due_cents, body.receivedCents, payment.amount_due_cents - body.receivedCents),
        env.DB.prepare(
          `INSERT INTO notifications (id, user_id, channel, template_key)
           VALUES (?, ?, 'in_app', 'payment_amount_mismatch')`,
        ).bind(crypto.randomUUID(), payment.guardian_user_id),
        env.DB.prepare("INSERT INTO notification_outbox (id, user_id, recipient_email, channel, template_key, payload_json) VALUES (?, ?, ?, 'email', 'payment_amount_mismatch', ?)")
          .bind(crypto.randomUUID(), payment.guardian_user_id, payment.email, JSON.stringify({ paymentBatchId: payment.id })),
        env.DB.prepare("INSERT INTO notification_outbox (id, user_id, channel, template_key, payload_json) VALUES (?, ?, 'push', 'payment_amount_mismatch', ?)")
          .bind(crypto.randomUUID(), payment.guardian_user_id, JSON.stringify({ paymentBatchId: payment.id })),
        env.DB.prepare("INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id, metadata_json) VALUES (?, ?, 'payment.amount_mismatch', 'payment_batch', ?, ?)")
          .bind(crypto.randomUUID(), actorUserId, payment.id, JSON.stringify({ receivedCents: body.receivedCents, reviewNote })),
      ]);
      return cmsJson({ ok: true, status: "amount_mismatch" });
    }
    const statements: D1PreparedStatement[] = [env.DB.prepare(
      "UPDATE payment_batches SET status = ?, review_note = ?, reviewed_by_user_id = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).bind(body.status, reviewNote || (payment.receipt_object_key ? null : "Aprobación manual sin comprobante"), actorUserId, payment.id)];
    if (body.status === "approved") statements.push(env.DB.prepare(
      `UPDATE orders SET status = 'confirmed', updated_at = CURRENT_TIMESTAMP
       WHERE id IN (SELECT order_id FROM payment_batch_orders WHERE payment_batch_id = ?) AND status = 'submitted'`,
    ).bind(payment.id));
    if (body.status === "approved") statements.push(
      env.DB.prepare("INSERT INTO notifications (id, user_id, channel, template_key) VALUES (?, ?, 'in_app', 'payment_approved')")
        .bind(crypto.randomUUID(), payment.guardian_user_id),
      env.DB.prepare("INSERT INTO notification_outbox (id, user_id, channel, template_key, payload_json) VALUES (?, ?, 'email', 'payment_approved', ?)")
        .bind(crypto.randomUUID(), payment.guardian_user_id, JSON.stringify({ paymentBatchId: payment.id })),
      env.DB.prepare("INSERT INTO notification_outbox (id, user_id, channel, template_key, payload_json) VALUES (?, ?, 'push', 'payment_approved', ?)")
        .bind(crypto.randomUUID(), payment.guardian_user_id, JSON.stringify({ paymentBatchId: payment.id })),
    );
    if (body.status === "rejected") statements.push(
      env.DB.prepare("INSERT INTO notifications (id, user_id, channel, template_key) VALUES (?, ?, 'in_app', 'payment_rejected')")
        .bind(crypto.randomUUID(), payment.guardian_user_id),
      env.DB.prepare("INSERT INTO notification_outbox (id, user_id, recipient_email, channel, template_key, payload_json) VALUES (?, ?, ?, 'email', 'payment_rejected', ?)")
        .bind(crypto.randomUUID(), payment.guardian_user_id, payment.email, JSON.stringify({ paymentBatchId: payment.id, reason: reviewNote })),
      env.DB.prepare("INSERT INTO notification_outbox (id, user_id, channel, template_key, payload_json) VALUES (?, ?, 'push', 'payment_rejected', ?)")
        .bind(crypto.randomUUID(), payment.guardian_user_id, JSON.stringify({ paymentBatchId: payment.id, reason: reviewNote })),
    );
    statements.push(env.DB.prepare(
      "INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id, metadata_json) VALUES (?, ?, ?, 'payment_batch', ?, ?)",
    ).bind(crypto.randomUUID(), actorUserId, `payment.${String(body.status)}`, payment.id,
      JSON.stringify({ reviewNote, manualWithoutReceipt: body.status === "approved" && !payment.receipt_object_key })));
    await env.DB.batch(statements);
    return cmsJson({ ok: true, status: body.status });
  }

  const batchActionMatch = url.pathname.match(/^\/api\/demo\/admin\/payment-batches\/([^/]+)\/action$/);
  if (request.method === "POST" && batchActionMatch) {
    const body = await boundedJson(request);
    if (!isRecord(body) || !["request_receipt", "remind_receipt", "cancel"].includes(String(body.action))) {
      return cmsJson({ error: "Acción inválida" }, { status: 400 });
    }
    if (body.action === "cancel") {
      const freshAuthResponse = requireFreshAuth(actor);
      if (freshAuthResponse) return freshAuthResponse;
    }
    const payment = await env.DB.prepare(
      `SELECT pb.id, pb.checkout_number, pb.guardian_user_id, pb.status, pb.receipt_object_key,
              pb.credit_applied_cents, pb.last_reminder_at, u.email
       FROM payment_batches pb JOIN app_users u ON u.id = pb.guardian_user_id
       WHERE pb.id = ? LIMIT 1`,
    ).bind(batchActionMatch[1]).first<{
      id: string; checkout_number: string; guardian_user_id: string; status: string; receipt_object_key: string | null;
      credit_applied_cents: number; last_reminder_at: string | null; email: string;
    }>();
    if (!payment) return cmsJson({ error: "Pago no encontrado" }, { status: 404 });
    const action = String(body.action);

    if (action === "cancel") {
      const reason = requiredText(body.reason, 500);
      if (!reason || reason.length < 5) return cmsJson({ error: "Indica el motivo de la cancelación" }, { status: 400 });
      if (!["pending", "under_review", "rejected", "amount_mismatch"].includes(payment.status)) {
        return cmsJson({ error: "Solo se pueden cancelar pedidos que todavía no tienen el pago aprobado" }, { status: 409 });
      }
      const linkedOrders = await env.DB.prepare(
        `SELECT o.id, o.status FROM orders o JOIN payment_batch_orders pbo ON pbo.order_id = o.id
         WHERE pbo.payment_batch_id = ? AND o.status != 'cancelled'`,
      ).bind(payment.id).all<{ id: string; status: string }>();
      const statements: D1PreparedStatement[] = [
        env.DB.prepare(
          `UPDATE menu_items SET remaining = remaining + COALESCE((
             SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
             JOIN payment_batch_orders pbo ON pbo.order_id = o.id
             WHERE pbo.payment_batch_id = ? AND o.menu_day_id = menu_items.menu_day_id
               AND oi.dish_id = menu_items.dish_id AND o.status != 'cancelled'
           ), 0)
           WHERE remaining IS NOT NULL AND EXISTS (
             SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
             JOIN payment_batch_orders pbo ON pbo.order_id = o.id
             WHERE pbo.payment_batch_id = ? AND o.menu_day_id = menu_items.menu_day_id
               AND oi.dish_id = menu_items.dish_id AND o.status != 'cancelled'
           )`,
        ).bind(payment.id, payment.id),
        env.DB.prepare(
          `UPDATE orders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
           WHERE id IN (SELECT order_id FROM payment_batch_orders WHERE payment_batch_id = ?) AND status != 'cancelled'`,
        ).bind(payment.id),
        ...linkedOrders.results.map((order) => env.DB.prepare(
          "INSERT INTO order_status_events (id, order_id, from_status, to_status, actor_user_id, note) VALUES (?, ?, ?, 'cancelled', ?, ?)",
        ).bind(crypto.randomUUID(), order.id, order.status, actorUserId, `Cancelado por Administración: ${reason}`)),
        env.DB.prepare(
          `UPDATE payment_batches SET status = 'cancelled', cancellation_reason = ?, review_note = ?,
           reviewed_by_user_id = ?, reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        ).bind(reason, reason, actorUserId, payment.id),
        env.DB.prepare("INSERT INTO notifications (id, user_id, channel, template_key) VALUES (?, ?, 'in_app', 'payment_cancelled')")
          .bind(crypto.randomUUID(), payment.guardian_user_id),
        env.DB.prepare("INSERT INTO notification_outbox (id, user_id, recipient_email, channel, template_key, payload_json) VALUES (?, ?, ?, 'email', 'payment_cancelled', ?)")
          .bind(crypto.randomUUID(), payment.guardian_user_id, payment.email, JSON.stringify({ paymentBatchId: payment.id, reason })),
        env.DB.prepare("INSERT INTO notification_outbox (id, user_id, channel, template_key, payload_json) VALUES (?, ?, 'push', 'payment_cancelled', ?)")
          .bind(crypto.randomUUID(), payment.guardian_user_id, JSON.stringify({ paymentBatchId: payment.id, reason })),
        env.DB.prepare("INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id, metadata_json) VALUES (?, ?, 'payment.cancelled', 'payment_batch', ?, ?)")
          .bind(crypto.randomUUID(), actorUserId, payment.id, JSON.stringify({ reason })),
      ];
      if (payment.credit_applied_cents > 0) statements.push(env.DB.prepare(
        `INSERT INTO credit_ledger (id, user_id, amount_cents, entry_type, reason, payment_batch_id, created_by_user_id)
         SELECT ?, ?, ?, 'cancellation_credit', ?, ?, ?
         WHERE NOT EXISTS (
           SELECT 1 FROM credit_ledger WHERE payment_batch_id = ? AND entry_type = 'cancellation_credit'
         )`,
      ).bind(crypto.randomUUID(), payment.guardian_user_id, payment.credit_applied_cents,
        `Crédito devuelto por cancelación administrativa de ${payment.checkout_number}`, payment.id, actorUserId, payment.id));
      await env.DB.batch(statements);
      return cmsJson({ ok: true, status: "cancelled" });
    }

    if (payment.receipt_object_key) return cmsJson({ error: "Este pago ya tiene un comprobante para revisar" }, { status: 409 });
    if (!["pending", "rejected"].includes(payment.status)) return cmsJson({ error: "Este pago ya no admite recordatorios" }, { status: 409 });
    if (action === "remind_receipt" && payment.last_reminder_at &&
        Date.now() - new Date(`${payment.last_reminder_at.replace(" ", "T")}Z`).getTime() < 10 * 60 * 1000) {
      return cmsJson({ error: "Espera al menos 10 minutos antes de enviar otro recordatorio" }, { status: 429 });
    }
    const templateKey = action === "request_receipt" ? "payment_receipt_requested" : "payment_receipt_reminder";
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE payment_batches SET receipt_requested_at = COALESCE(receipt_requested_at, CURRENT_TIMESTAMP),
         receipt_request_count = receipt_request_count + 1,
         last_reminder_at = CASE WHEN ? = 'remind_receipt' THEN CURRENT_TIMESTAMP ELSE last_reminder_at END,
         updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).bind(action, payment.id),
      env.DB.prepare("INSERT INTO notifications (id, user_id, channel, template_key) VALUES (?, ?, 'in_app', ?)")
        .bind(crypto.randomUUID(), payment.guardian_user_id, templateKey),
      env.DB.prepare("INSERT INTO notification_outbox (id, user_id, recipient_email, channel, template_key, payload_json) VALUES (?, ?, ?, 'email', ?, ?)")
        .bind(crypto.randomUUID(), payment.guardian_user_id, payment.email, templateKey, JSON.stringify({ paymentBatchId: payment.id })),
      env.DB.prepare("INSERT INTO notification_outbox (id, user_id, channel, template_key, payload_json) VALUES (?, ?, 'push', ?, ?)")
        .bind(crypto.randomUUID(), payment.guardian_user_id, templateKey, JSON.stringify({ paymentBatchId: payment.id })),
      env.DB.prepare("INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, ?, 'payment_batch', ?)")
        .bind(crypto.randomUUID(), actorUserId, `payment.${action}`, payment.id),
    ]);
    return cmsJson({ ok: true, action });
  }

  if (request.method === "GET" && url.pathname === "/api/demo/admin/support") {
    const requests = await env.DB.prepare(
      `SELECT sr.*, u.display_name, o.order_number FROM support_requests sr JOIN app_users u ON u.id = sr.user_id
       LEFT JOIN orders o ON o.id = sr.order_id
       ORDER BY CASE sr.status WHEN 'open' THEN 0 ELSE 1 END, sr.created_at DESC LIMIT 100`,
    ).all();
    return cmsJson({ requests: requests.results });
  }

  const supportMatch = url.pathname.match(/^\/api\/demo\/admin\/support\/([^/]+)$/);
  if (request.method === "PATCH" && supportMatch) {
    const body = await boundedJson(request);
    if (!isRecord(body) || !["open", "in_progress", "resolved", "closed"].includes(String(body.status)) ||
        typeof body.adminNote !== "string" || body.adminNote.length > 2000) {
      return cmsJson({ error: "Respuesta o estado inválido" }, { status: 400 });
    }
    const adminNote = body.adminNote.trim();
    const support = await env.DB.prepare(
      `SELECT sr.id, sr.user_id, sr.order_id, sr.admin_note, u.email
       FROM support_requests sr JOIN app_users u ON u.id = sr.user_id WHERE sr.id = ? LIMIT 1`,
    ).bind(supportMatch[1]).first<{ id: string; user_id: string; order_id: string | null; admin_note: string | null; email: string }>();
    if (!support) return cmsJson({ error: "Mensaje no encontrado" }, { status: 404 });
    const statements: D1PreparedStatement[] = [
      env.DB.prepare("UPDATE support_requests SET status = ?, admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(body.status, adminNote || null, support.id),
      env.DB.prepare("INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id, metadata_json) VALUES (?, ?, 'support.updated', 'support_request', ?, ?)")
        .bind(crypto.randomUUID(), actorUserId, support.id, JSON.stringify({ status: body.status })),
    ];
    if (adminNote && adminNote !== support.admin_note) {
      statements.push(
        env.DB.prepare("INSERT INTO notifications (id, user_id, order_id, channel, template_key) VALUES (?, ?, ?, 'in_app', 'support_response')")
          .bind(crypto.randomUUID(), support.user_id, support.order_id),
      );
      const channels = await supportResponseChannels(env, support.user_id);
      if (channels.email) statements.push(
        env.DB.prepare("INSERT INTO notification_outbox (id, user_id, order_id, recipient_email, channel, template_key, payload_json) VALUES (?, ?, ?, ?, 'email', 'support_response', ?)")
          .bind(crypto.randomUUID(), support.user_id, support.order_id, support.email, JSON.stringify({ supportRequestId: support.id })),
      );
      if (channels.push) statements.push(
        env.DB.prepare("INSERT INTO notification_outbox (id, user_id, order_id, channel, template_key, payload_json) VALUES (?, ?, ?, 'push', 'support_response', ?)")
          .bind(crypto.randomUUID(), support.user_id, support.order_id, JSON.stringify({ supportRequestId: support.id })),
      );
    }
    await env.DB.batch(statements);
    return cmsJson({ ok: true, status: body.status });
  }

  if (request.method === "POST" && url.pathname === "/api/demo/admin/dishes") {
    const input = parseCmsDish(await boundedJson(request));
    if (!input) return cmsJson({ error: "Datos del platillo inválidos" }, { status: 400 });
    const dishId = crypto.randomUUID();
    await writeDish(env, actorUserId, dishId, input, true);
    return cmsJson({ dishId }, { status: 201 });
  }

  const dishMatch = url.pathname.match(/^\/api\/demo\/admin\/dishes\/([^/]+)$/);
  if (request.method === "PATCH" && dishMatch) {
    const input = parseCmsDish(await boundedJson(request));
    if (!input) return cmsJson({ error: "Datos del platillo inválidos" }, { status: 400 });
    const exists = await env.DB.prepare("SELECT id FROM dishes WHERE id = ? LIMIT 1").bind(dishMatch[1]).first();
    if (!exists) return cmsJson({ error: "Platillo no encontrado" }, { status: 404 });
    await writeDish(env, actorUserId, dishMatch[1], input, false);
    return cmsJson({ ok: true, dishId: dishMatch[1] });
  }

  if (request.method === "DELETE" && dishMatch) {
    const result = await env.DB.prepare("UPDATE dishes SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(dishMatch[1]).run();
    if (!result.meta.changes) return cmsJson({ error: "Platillo no encontrado" }, { status: 404 });
    await env.DB.prepare(
      "INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, 'dish.deactivated', 'dish', ?)",
    ).bind(crypto.randomUUID(), actorUserId, dishMatch[1]).run();
    return cmsJson({ ok: true });
  }

  if (request.method === "POST" && url.pathname === "/api/demo/admin/media") {
    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (contentLength > 6_000_000) return cmsJson({ error: "La imagen debe pesar menos de 6 MB" }, { status: 413 });
    const form = await request.formData();
    const entry = form.get("file");
    if (!(entry instanceof File)) return cmsJson({ error: "Falta la imagen" }, { status: 400 });
    const extensions: Record<string, string> = {
      "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif",
    };
    const extension = extensions[entry.type];
    if (!extension || entry.size < 1 || entry.size > 5_000_000) {
      return cmsJson({ error: "Formato o tamaño de imagen no permitido" }, { status: 415 });
    }
    const objectKey = `catalog/${crypto.randomUUID()}.${extension}`;
    await env.MEDIA.put(objectKey, entry.stream(), {
      httpMetadata: { contentType: entry.type, cacheControl: "public, max-age=31536000, immutable" },
      customMetadata: { originalName: entry.name.slice(0, 180), purpose: "catalog" },
    });
    await env.DB.prepare(
      `INSERT INTO cms_media (id, object_key, original_name, content_type, size_bytes, uploaded_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), objectKey, entry.name.slice(0, 180), entry.type, entry.size, actorUserId).run();
    return cmsJson({ objectKey, url: `/api/public/media/${objectKey}` }, { status: 201 });
  }

  if (request.method === "PUT" && url.pathname === "/api/demo/admin/calendar") {
    const body = await boundedJson(request);
    if (!isRecord(body) || typeof body.serviceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.serviceDate) ||
        body.serviceType !== "lunch" ||
        !["draft", "published", "closed", "cancelled"].includes(String(body.status)) ||
        typeof body.deliveryTime !== "string" || !/^\d{2}:\d{2}$/.test(body.deliveryTime) ||
        typeof body.cutoffTime !== "string" || !/^\d{2}:\d{2}$/.test(body.cutoffTime) ||
        typeof body.capacity !== "number" || !Number.isInteger(body.capacity) || body.capacity < 0 || body.capacity > 10_000 ||
        !Array.isArray(body.dishIds) || body.dishIds.some((id) => typeof id !== "string")) {
      return cmsJson({ error: "Configuración de calendario inválida" }, { status: 400 });
    }
    const window = await env.DB.prepare("SELECT id FROM service_windows WHERE school_id = 'school_eis' AND service_type = ? LIMIT 1")
      .bind(body.serviceType).first<{ id: string }>();
    if (!window) return cmsJson({ error: "Servicio no encontrado" }, { status: 404 });
    const uniqueDishIds = [...new Set(body.dishIds as string[])];
    if (uniqueDishIds.length) {
      const available = await env.DB.prepare(`SELECT COUNT(*) AS count FROM dishes WHERE is_active = 1 AND id IN (${uniqueDishIds.map(() => "?").join(",")})`)
        .bind(...uniqueDishIds).first<{ count: number }>();
      if (Number(available?.count ?? 0) !== uniqueDishIds.length) return cmsJson({ error: "Un platillo ya no está disponible" }, { status: 409 });
    }
    const exceptionStatus = body.status === "cancelled" ? "cancelled" : body.status === "closed" ? "closed" : "open";
    await env.DB.prepare(
      `INSERT INTO service_window_exceptions (id, service_window_id, service_date, status, delivery_time, cutoff_time, capacity, message_es, message_en, updated_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(service_window_id, service_date) DO UPDATE SET status = excluded.status,
       delivery_time = excluded.delivery_time, cutoff_time = excluded.cutoff_time, capacity = excluded.capacity,
       message_es = excluded.message_es, message_en = excluded.message_en,
       updated_by_user_id = excluded.updated_by_user_id, updated_at = CURRENT_TIMESTAMP`,
    ).bind(crypto.randomUUID(), window.id, body.serviceDate, exceptionStatus, body.deliveryTime, body.cutoffTime,
      body.capacity, typeof body.messageEs === "string" ? body.messageEs.slice(0, 240) : null,
      typeof body.messageEn === "string" ? body.messageEn.slice(0, 240) : null, actorUserId).run();
    await env.DB.prepare(
      `INSERT INTO menu_days (id, school_id, service_window_id, service_date, status, published_at)
       VALUES (?, 'school_eis', ?, ?, ?, CASE WHEN ? = 'published' THEN CURRENT_TIMESTAMP ELSE NULL END)
       ON CONFLICT(school_id, service_window_id, service_date) DO UPDATE SET status = excluded.status,
       published_at = CASE WHEN excluded.status = 'published' THEN CURRENT_TIMESTAMP ELSE menu_days.published_at END`,
    ).bind(crypto.randomUUID(), window.id, body.serviceDate, body.status, body.status).run();
    const menuDay = await env.DB.prepare("SELECT id FROM menu_days WHERE school_id = 'school_eis' AND service_window_id = ? AND service_date = ? LIMIT 1")
      .bind(window.id, body.serviceDate).first<{ id: string }>();
    if (!menuDay) throw new Error("menu_day_not_created");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM menu_items WHERE menu_day_id = ?").bind(menuDay.id),
      ...uniqueDishIds.map((dishId, index) => env.DB.prepare(
        "INSERT INTO menu_items (menu_day_id, dish_id, capacity, remaining, sort_order) VALUES (?, ?, ?, ?, ?)",
      ).bind(menuDay.id, dishId, body.capacity, body.capacity, (index + 1) * 10)),
      env.DB.prepare(
        "INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, 'calendar.updated', 'menu_day', ?)",
      ).bind(crypto.randomUUID(), actorUserId, menuDay.id),
    ]);
    return cmsJson({ ok: true, menuDayId: menuDay.id });
  }

  return cmsJson({ error: "Not found" }, { status: 404 });
}

export async function handlePublicMedia(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (request.method !== "GET" || !url.pathname.startsWith("/api/public/media/catalog/")) return null;
  const objectKey = url.pathname.slice("/api/public/media/".length);
  if (!/^catalog\/[a-f0-9-]+\.(jpg|png|webp|avif)$/.test(objectKey)) return cmsJson({ error: "Not found" }, { status: 404 });
  const object = await env.MEDIA.get(objectKey);
  if (!object) return cmsJson({ error: "Not found" }, { status: 404 });
  const headers = new Headers({ "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  return new Response(object.body, { headers });
}
import { authorizeRequest, requireFreshAuth } from "./auth";
