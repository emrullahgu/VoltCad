// Team: koltuk yönetimi ve yönetici davetleri. Bir kullanıcı en çok bir ekipte olabilir. Roller: owner (tek), admin, member.
// Koltuk sayısı ve süre ekip aboneliğinden gelir (ödeme birimi Ü6.3 ya da yönetici uç noktası applyTeamSubscription).
// Koltuk denetimi: üye sayısı + bekleyen davet ≤ koltuk. Davet bağlantısı 7 gün geçerli, sunucuda yalnız özeti durur.
import { HttpError } from './http.js';
import { requireUser, teamOf, memberRole } from './accounts.js';
import { parseUntil } from './entitlements.js';
import { newId, randomToken, sha256Hex, normEmail, cleanLine, DAY } from './util.js';
import { actorRef } from './audit.js';
import { PLANS } from '../../src/license/plans.js';

export const INVITE_TTL = 7 * DAY;
const ROLES = ['admin', 'member'];

export function createTeams(ctx) {
  const pendingInvites = (teamId) => ctx.store.filter('invites', (i) => i.team === teamId && i.exp > ctx.now());
  const seatsUsed = (tm) => Object.keys(tm.members).length + pendingInvites(tm.id).length;

  function loadTeam(req, { admin = false } = {}) {
    const { user } = requireUser(ctx, req);
    const tm = ctx.store.get('teams', req.params.id);
    const role = memberRole(tm, user.id);
    if (!tm || !role) throw new HttpError(404, 'not_found');
    if (admin && role !== 'owner' && role !== 'admin') throw new HttpError(403, 'forbidden', 'Yalnız ekip yöneticisi');
    return { user, tm, role };
  }

  /** Süresi bitmiş ekibin koltuk sayısı kayıtta durur ama yeni üye alınmaz; var olan üyeler ve bekleyen davetler silinmez */
  const requireLive = (tm) => { if (!(Number(tm.until) > ctx.now())) throw new HttpError(409, 'team_expired', 'Ekip aboneliğinin süresi dolmuş'); };

  function view(tm) {
    return {
      id: tm.id, name: tm.name, owner: tm.owner, seats: tm.seats, seats_used: seatsUsed(tm), min_seats: PLANS.team.minSeats,
      until: tm.until, active: Number(tm.until) > ctx.now() && tm.seats >= 1,
      members: Object.entries(tm.members).map(([id, role]) => { const u = ctx.store.get('users', id); return { id, role, email: u?.email || '', name: u?.name || '' }; }),
      invites: pendingInvites(tm.id).map((i) => ({ id: i.id, email: i.email, role: i.role, expires_at: i.exp })),
    };
  }

  /** POST /v1/teams {name} — kurucu sahip olur; koltuklar abonelik gelince açılır */
  function create(req) {
    const { user } = requireUser(ctx, req);
    if (!user.emailVerified) throw new HttpError(403, 'email_unverified');
    if (teamOf(ctx, user.id)) throw new HttpError(409, 'already_in_team', 'Zaten bir ekiptesiniz');
    const name = cleanLine(req.body.name, 80);
    if (!name) throw new HttpError(400, 'invalid_name');
    const tm = { id: newId('t_'), name, owner: user.id, seats: 0, until: 0, members: { [user.id]: 'owner' }, createdAt: ctx.now() };
    ctx.store.put('teams', tm.id, tm);
    ctx.audit.append('team.created', { actor: user.id, ip: req.ip, details: { team: tm.id } });
    ctx.store.persist(ctx.audit);
    return { status: 201, body: view(tm) };
  }

  function get(req) { const { tm } = loadTeam(req); return { body: view(tm) }; }

  /** POST /v1/teams/:id/invites {email, role} */
  async function invite(req) {
    const { user, tm } = loadTeam(req, { admin: true });
    const email = normEmail(req.body.email);
    if (!email) throw new HttpError(400, 'invalid_email');
    const role = ROLES.includes(req.body.role) ? req.body.role : 'member';
    if (seatsUsed(tm) >= tm.seats) throw new HttpError(409, 'no_seats', 'Boş koltuk yok', { seats: tm.seats, seats_used: seatsUsed(tm) });
    requireLive(tm);
    const existing = ctx.store.userByEmail(email);
    if (existing && memberRole(tm, existing.id)) throw new HttpError(409, 'already_member');
    if (pendingInvites(tm.id).some((i) => i.email === email)) throw new HttpError(409, 'already_invited');
    if (!ctx.limiter.hit('email_send', email).ok) throw new HttpError(429, 'rate_limited');
    const token = randomToken();
    const inv = { id: newId('i_'), team: tm.id, email, role, by: user.id, exp: ctx.now() + INVITE_TTL };
    ctx.store.put('invites', sha256Hex(token), inv);
    const mail = { to: email, kind: 'invite', token, subject: `VoltCAD ekibine davet: ${tm.name}`, text: `"${tm.name}" ekibine davet edildiniz. Kabul etmek için VoltCAD'de giriş yapın ve şu kodu girin ya da bağlantıyı açın: ${ctx.config.issuer}/invite?token=${token}` };
    try { await ctx.mailer.send(mail); } catch (err) {
      // e-posta gitmediyse davet de yoktur: koltuk dolu görünmesin, yönetici yeniden deneyebilsin
      ctx.store.del('invites', sha256Hex(token));
      ctx.log('[e-posta]', 'invite', err?.message || err);
      throw new HttpError(503, 'mail_failed', 'Davet e-postası gönderilemedi; biraz sonra yeniden deneyin');
    }
    ctx.audit.append('team.invited', { actor: user.id, ip: req.ip, details: { team: tm.id, invite: inv.id, role } });
    ctx.store.persist(ctx.audit);
    return { status: 201, body: { id: inv.id, email, role, expires_at: inv.exp } };
  }

  /** POST /v1/teams/invites/accept {token} — davet edilen adresle (doğrulanmış) giriş yapılmış olmalı */
  function accept(req) {
    const { user } = requireUser(ctx, req);
    const id = sha256Hex(String(req.body.token || ''));
    const inv = ctx.store.get('invites', id);
    if (!inv || inv.exp < ctx.now()) throw new HttpError(400, 'invalid_token', 'Davet geçersiz ya da süresi dolmuş');
    if (!user.emailVerified || user.email !== inv.email) throw new HttpError(403, 'email_mismatch', 'Davet bu hesabın doğrulanmış e-posta adresine gönderilmedi');
    if (teamOf(ctx, user.id)) throw new HttpError(409, 'already_in_team');
    const tm = ctx.store.get('teams', inv.team);
    if (!tm) throw new HttpError(400, 'invalid_token');
    if (Object.keys(tm.members).length >= tm.seats) throw new HttpError(409, 'no_seats', 'Boş koltuk yok'); // davet harcanmaz
    requireLive(tm); // yenilenince aynı davet kabul edilir
    ctx.store.del('invites', id);
    tm.members[user.id] = inv.role;
    ctx.audit.append('team.joined', { actor: user.id, ip: req.ip, details: { team: tm.id, role: inv.role } });
    ctx.store.persist(ctx.audit);
    return { body: view(tm) };
  }

  function cancelInvite(req) {
    const { user, tm } = loadTeam(req, { admin: true });
    for (const [k, v] of ctx.store.t.invites) if (v.team === tm.id && v.id === req.params.inviteId) { ctx.store.del('invites', k); ctx.audit.append('team.invite_cancelled', { actor: user.id, ip: req.ip, details: { team: tm.id } }); ctx.store.persist(ctx.audit); return { body: { ok: true } }; }
    throw new HttpError(404, 'not_found');
  }

  /**
   * DELETE /v1/teams/:id/members/:userId — yönetici çıkarır ya da üye kendisi ayrılır; üyenin cihaz belirteçleri iptal edilir ve
   * depo hizmeti üyelikleri, oluşturduğu bağlantıları ve eldeki hizmet belirtecini düşürür (iş kutusu: depo kapalıysa yinelenir)
   */
  function removeMember(req) {
    const { user: actor } = requireUser(ctx, req);
    const tm = ctx.store.get('teams', req.params.id);
    const actorRole = memberRole(tm, actor.id);
    if (!tm || !actorRole) throw new HttpError(404, 'not_found');
    const target = req.params.userId;
    const self = target === actor.id;
    if (!self && actorRole !== 'owner' && actorRole !== 'admin') throw new HttpError(403, 'forbidden');
    if (!memberRole(tm, target)) throw new HttpError(404, 'not_found');
    if (tm.members[target] === 'owner') throw new HttpError(409, 'owner', 'Sahip çıkarılamaz; önce sahipliği devredin');
    if (!self && actorRole === 'admin' && tm.members[target] === 'admin') throw new HttpError(403, 'forbidden', 'Yöneticiyi yalnız sahip çıkarabilir');
    delete tm.members[target];
    for (const d of ctx.store.filter('devices', (x) => x.user === target)) ctx.entitlements.revokeDevice(d, 'team_removed');
    ctx.outbox.add('storage.removeTeamMember', { teamId: tm.id, userId: target });
    ctx.audit.append('team.member_removed', { actor: actor.id, ip: req.ip, details: { team: tm.id, member: actorRef(target) } });
    ctx.store.persist(ctx.audit);
    return { body: view(tm) };
  }

  /** PATCH /v1/teams/:id/members/:userId {role} — rol değişikliği (sahip devri: role:"owner", yalnız sahip) */
  function setRole(req) {
    const { user, tm, role } = loadTeam(req, { admin: true });
    const target = req.params.userId;
    if (!memberRole(tm, target)) throw new HttpError(404, 'not_found');
    const want = req.body.role;
    if (want === 'owner') {
      if (role !== 'owner') throw new HttpError(403, 'forbidden');
      tm.members[tm.owner] = 'admin'; tm.members[target] = 'owner'; tm.owner = target;
    } else {
      if (!ROLES.includes(want)) throw new HttpError(400, 'invalid_role');
      if (tm.members[target] === 'owner') throw new HttpError(409, 'owner');
      if (role === 'admin' && tm.members[target] === 'admin' && target !== user.id) throw new HttpError(403, 'forbidden');
      tm.members[target] = want;
    }
    ctx.audit.append('team.role_changed', { actor: user.id, ip: req.ip, details: { team: tm.id, member: actorRef(target), role: want } });
    ctx.store.persist(ctx.audit);
    return { body: view(tm) };
  }

  /**
   * Ekip aboneliği: seats ≥ PLANS.team.minSeats, until ms (zorunlu; geçmiş zaman = bitmiş). Abonelik biterse kademesi düşen
   * üyelerin eldeki belirteçleri iptal listesine girer.
   * source: 'billing' → tm.paid, 'admin' → tm.grant. İkisi ayrı durur; tm.seats / tm.until süren kaynakların büyüğüdür (ödeme
   * birimi yönetici atamasını kısaltmaz, koltuğunu azaltmaz). Biri bitince saatlik eşitleme kalanı yeniden işler.
   * Ödenen koltuk üye sayısının altındaysa üye atılmaz: koltuk üye sayısında kalır, yeni davet açılmaz.
   */
  function applyTeamSubscription({ teamId, seats, until, source = 'admin' }) {
    const tm = ctx.store.get('teams', teamId);
    if (!tm) throw new HttpError(404, 'not_found');
    const n = Math.floor(Number(seats));
    if (!(n >= PLANS.team.minSeats) || n > 10000) throw new HttpError(400, 'invalid_seats', `Team en az ${PLANS.team.minSeats} koltuk`);
    const members = Object.keys(tm.members).length, billing = source === 'billing';
    if (!billing && n < members) throw new HttpError(409, 'seats_below_members', 'Koltuk sayısı üye sayısından az olamaz');
    const end = parseUntil(until), now = ctx.now();
    const own = end > now ? { seats: n, until: end } : null;
    // eski kayıt: yönetici ataması yalnız seats / until alanlarında duruyordu
    const grant = billing ? tm.grant ?? (!tm.billing && tm.until > now ? { seats: tm.seats, until: tm.until } : null) : own;
    const paid = billing ? own : tm.paid ?? null;
    const live = [grant, paid].filter((x) => x && x.until > now);
    const total = Math.max(members, ...(live.length ? live.map((x) => x.seats) : [n]));
    const last = live.length ? Math.max(...live.map((x) => x.until)) : Math.min(tm.until || end, end);
    const same = tm.seats === total && tm.until === last;
    ctx.entitlements.applyPlanChange(Object.keys(tm.members), () => { Object.assign(tm, { grant, paid, seats: total, until: last }); });
    // değişiklik yoksa yazılmaz: saatlik eşitleme denetim kaydını doldurmasın
    if (!billing || !same) ctx.audit.append('team.subscription', { details: { team: tm.id, seats: tm.seats, until: tm.until, source: billing ? 'billing' : 'admin' } });
    ctx.store.persist(ctx.audit);
    return view(tm);
  }

  return { create, get, invite, accept, cancelInvite, removeMember, setRole, applyTeamSubscription, view };
}
