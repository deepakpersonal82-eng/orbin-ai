export type ToolCall = { id: string; name: string; arguments: Record<string, unknown> };

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

/** A tool the model may call; `parameters` is a JSON schema. */
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

export type LlmRequest = { system: string; messages: ChatMessage[]; tools: ToolSpec[]; businessName?: string; language?: string };
/** Either a final answer (`toolCalls` empty) or a request to run tools and call the model again. */
export type LlmResponse = { text: string; language: string; toolCalls: ToolCall[] };

export interface LlmProvider {
  /** Provider identifier recorded on AI runs (e.g. `mock`, `openai-compatible`). */
  readonly name: string;
  /** True when responses are generated deterministically without a real model. */
  readonly simulated: boolean;
  chat(request: LlmRequest): Promise<LlmResponse>;
}

/** Prefix of a mock reply that is waiting for booking details; the next customer message continues the booking. */
const FLOW_PREFIX = /^To (book|check|cancel|reschedule)\b/;
const CANCEL_INTENT = /\bcancel\w*\b/i;
const RESCHEDULE_INTENT = /\b(reschedul\w*|move|postpone)\b/i;
const AFFIRMATIVE = /^\s*(yes|yep|yeah|confirm|confirmed|ok|okay|sure|go ahead|haan|haa|ji|हाँ|हां|जी|sí|si|oui|ja|sim)(?=$|[\s.,!])/iu;
const HANDOVER_INTENT = /\b(human|agent|representative|real person|staff member)\b/i;
const BOOKING_INTENT = /\b(book|booking|appointment|reserve|reservation|schedule|availab\w*|free slots?|slots?)\b/i;
const HOURS_INTENT = /\b(hours|open|opening|close|closing|timings?)\b/i;
const SERVICES_INTENT = /\b(services?|price|prices|pricing|cost|costs|how much|offer|menu)\b/i;
const ADDRESS_INTENT = /\b(address|where|located|location|directions)\b/i;
const NAME_STOP_WORDS = new Set(['and', 'email', 'e-mail', 'phone', 'mobile', 'my', 'number', 'at', 'on', 'i', 'please']);
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Deterministic stand-in for a real model, used in development, tests and the playground when no provider is configured.
 * It behaves like a small receptionist and only calls the tools it is offered: hand over on request, answer hours,
 * services and address from get_business_info, and walk a booking through get_business_info, check_availability and
 * book_appointment, asking for whatever detail is missing.
 */
export class MockLlmProvider implements LlmProvider {
  readonly name = 'mock';
  readonly simulated = true;

  // The mock only speaks English, whatever language was requested, and says so in `language`.
  async chat(request: LlmRequest): Promise<LlmResponse> {
    const reply = (text: string): LlmResponse => ({ text, language: 'en', toolCalls: [] });
    const call = (name: string, args: Record<string, unknown>): LlmResponse => ({
      text: '',
      language: 'en',
      toolCalls: [{ id: `mock_${name}_${request.messages.length}`, name, arguments: args }],
    });
    const offered = new Set(request.tools.map((t) => t.name));
    const results = toolResultsOfCurrentTurn(request.messages);
    const window = bookingWindow(request.messages);
    const latest = window[window.length - 1] ?? '';
    const business = request.businessName ?? 'the business';

    if (HANDOVER_INTENT.test(latest)) {
      if (!offered.has('handover_to_human')) return reply('I will pass your request to a team member.');
      if (!results.has('handover_to_human')) return call('handover_to_human', { reason: 'customer_request' });
      return reply('I will connect you with a team member.');
    }

    const manage = window.some((text) => CANCEL_INTENT.test(text) || RESCHEDULE_INTENT.test(text));
    if (manage && offered.has('find_my_appointments')) return this.manage(window, results, offered, reply, call);

    const booking = window.some((text) => BOOKING_INTENT.test(text)) || window.length > 1;
    if (booking && offered.has('get_business_info') && offered.has('check_availability')) {
      return this.booking(window, results, offered, reply, call);
    }

    const infoIntent = HOURS_INTENT.test(latest) || SERVICES_INTENT.test(latest) || ADDRESS_INTENT.test(latest);
    if (infoIntent && offered.has('get_business_info')) {
      const info = results.get('get_business_info');
      if (!info) return call('get_business_info', {});
      return reply(describeBusiness(info, latest));
    }

    if (offered.has('search_knowledge') && isQuestion(latest)) {
      const found = results.get('search_knowledge');
      if (!found) return call('search_knowledge', { query: latest });
      const top = Array.isArray(found.results) ? found.results[0] : undefined;
      if (top?.content) return reply(`Here is what I found: ${String(top.content).slice(0, 300)}`);
    }
    return reply(`Thanks for contacting ${business}. I can help with general information and appointments.`);
  }

  /** Cancel or reschedule an appointment: verify the customer if needed, pick the appointment, propose, then confirm. */
  private manage(
    window: string[],
    results: Map<string, any>,
    offered: Set<string>,
    reply: (text: string) => LlmResponse,
    call: (name: string, args: Record<string, unknown>) => LlmResponse,
  ): LlmResponse {
    const latest = window[window.length - 1] ?? '';
    const reschedule = lastMatch(window, (t) => (CANCEL_INTENT.test(t) ? false : RESCHEDULE_INTENT.test(t) ? true : undefined)) ?? false;
    const verb = reschedule ? 'reschedule' : 'cancel';
    const email = findEmail(window);
    // Only a code in the latest message: an earlier one has already been checked.
    const code = latest.match(/(?<![\d-])\d{6}(?![\d-])/)?.[0];
    const verification = results.get('verify_customer');
    if (offered.has('verify_customer') && email && code && !verification) return call('verify_customer', { email, code });
    if (verification?.verified === false) return reply(`To ${verb}, please check the code: it was not accepted (${verification.reason}).`);

    const found = results.get('find_my_appointments');
    if (!found) return call('find_my_appointments', {});
    if (found.error) return reply(`Sorry, I cannot look up appointments here: ${found.error}`);
    const list: any[] = found.appointments ?? [];
    if (!list.length) {
      if (!offered.has('verify_customer'))
        return reply('I could not find any upcoming appointments booked in this chat. A team member can help.');
      if (verification?.verified) return reply(`I could not find any upcoming appointments for ${email}.`);
      if (!email) return reply(`To ${verb}, I first need to verify you. Please share the email address you booked with.`);
      if (!verification) return call('verify_customer', { email });
      if (verification.sent === false) return reply(`To ${verb}, please try again later: too many codes were requested.`);
      return reply(`To ${verb}, please enter the 6-digit code we sent to ${email}.`);
    }
    const target = list.length === 1 ? list[0] : list.find((a) => window.some((t) => t.includes(a.date) && t.includes(a.time)));
    if (!target) return reply(`To ${verb}, which appointment? ${list.map((a) => `${a.service} on ${a.date} at ${a.time}`).join('; ')}.`);
    const what = `${target.service} on ${target.date} at ${target.time}`;
    const yes = AFFIRMATIVE.test(latest);

    if (!reschedule) {
      const result = results.get('cancel_appointment');
      if (!result) return call('cancel_appointment', { appointmentId: target.appointmentId, ...(yes ? { confirm: true } : {}) });
      if (result.error) return reply(`Sorry, I could not cancel it: ${result.error}`);
      if (result.cancelled) return reply(`Your ${what} has been cancelled.`);
      return reply(`To cancel your ${what}, reply YES to confirm.`);
    }

    const dates = window.flatMap((t) => t.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []).filter((d) => d !== target.date);
    const times = window.flatMap((t) => allTimes(t)).filter((t) => t !== target.time);
    const date = dates[dates.length - 1] ?? target.date;
    const time = times[times.length - 1];
    if (!time) {
      if (!offered.has('check_availability')) return reply(`To reschedule your ${what}, which new date and time would you like?`);
      const availability = results.get('check_availability');
      if (!availability) return call('check_availability', { serviceId: target.serviceId, date });
      const free = (availability.slots ?? []).map((s: any) => s.time).filter((t: string) => !(date === target.date && t === target.time));
      if (!free.length) return reply(`To reschedule, please choose another date: there are no free times on ${date}.`);
      return reply(`To reschedule your ${what}, choose a new time on ${date}. Available times: ${free.slice(0, 12).join(', ')}.`);
    }
    const result = results.get('reschedule_appointment');
    if (!result)
      return call('reschedule_appointment', { appointmentId: target.appointmentId, date, time, ...(yes ? { confirm: true } : {}) });
    if (result.error) return reply(`To reschedule, please check the details: ${result.error}`);
    if (result.rescheduled) return reply(`Your ${target.service} is now on ${date} at ${time}.`);
    if (result.reason === 'SLOT_UNAVAILABLE') {
      const alternatives = (result.alternatives ?? []).slice(0, 12).join(', ');
      return reply(
        `To reschedule, please choose another time: ${time} on ${date} is not available.${alternatives ? ` Available times: ${alternatives}.` : ''}`,
      );
    }
    return reply(`To reschedule your ${what} to ${date} at ${time}, reply YES to confirm.`);
  }

  private booking(
    window: string[],
    results: Map<string, any>,
    offered: Set<string>,
    reply: (text: string) => LlmResponse,
    call: (name: string, args: Record<string, unknown>) => LlmResponse,
  ): LlmResponse {
    const info = results.get('get_business_info');
    if (!info) return call('get_business_info', {});
    if (info.error) return reply(`Sorry, I could not load our booking details right now. ${info.error}`);
    const services: any[] = Array.isArray(info.services) ? info.services : [];
    if (!services.length) return reply('Online booking is not available for any service at the moment. Please contact us directly.');

    const service = findService(window, services) ?? (services.length === 1 ? services[0] : undefined);
    if (!service) return reply(`To book, which service would you like? We offer: ${services.map((s) => s.name).join(', ')}.`);
    const date = findDate(window, String(info.today ?? ''));
    if (!date) return reply(`To book a ${service.name}, which date would you like (YYYY-MM-DD)?`);

    const availability = results.get('check_availability');
    if (!availability) return call('check_availability', { serviceId: service.id, date });
    if (availability.error) return reply(`To book, please choose another date: ${availability.error}`);
    const times: string[] = (availability.slots ?? []).map((s: any) => s.time);
    if (!times.length) return reply(`To book, please choose another date: there are no free ${service.name} slots on ${date}.`);

    const time = findTime(window);
    const choices = `Available times: ${times.slice(0, 12).join(', ')}.`;
    if (!time) return reply(`To book a ${service.name} on ${date}, please choose a time. ${choices}`);
    if (!times.includes(time)) return reply(`To book, please choose another time: ${time} is not available on ${date}. ${choices}`);
    if (!offered.has('book_appointment'))
      return reply(`${time} on ${date} is available for a ${service.name}. Please contact us to complete the booking.`);

    const name = findName(window);
    const email = findEmail(window);
    const phone = findPhone(window);
    if (!name || (!email && !phone))
      return reply(`To book a ${service.name} on ${date} at ${time}, please share your name and an email address or phone number.`);

    const booked = results.get('book_appointment');
    if (!booked) {
      return call('book_appointment', {
        serviceId: service.id,
        date,
        time,
        customerName: name,
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
      });
    }
    if (booked.error) return reply(`To book, please check your details: ${booked.error}`);
    if (booked.dryRun)
      return reply(`I can book a ${service.name} on ${date} at ${time} for ${name}. (Test mode: no appointment was created.)`);
    if (!booked.booked) {
      if (booked.reason === 'BOOKING_LIMIT')
        return reply('This chat has already made the maximum number of bookings. A team member can help with more.');
      const alternatives =
        Array.isArray(booked.alternatives) && booked.alternatives.length
          ? ` Available times: ${booked.alternatives.slice(0, 12).join(', ')}.`
          : '';
      return reply(`To book, please choose another time: ${time} on ${date} was just taken.${alternatives}`);
    }
    const state = booked.status === 'requested' ? 'requested and awaiting confirmation' : 'confirmed';
    return reply(`Your ${service.name} on ${date} at ${time} is ${state}. Reference: ${String(booked.appointmentId).slice(0, 8)}.`);
  }
}

/** Parsed results of the tools called since the latest customer message (last result per tool). */
function toolResultsOfCurrentTurn(messages: ChatMessage[]): Map<string, any> {
  const results = new Map<string, any>();
  for (let i = messages.length - 1; i >= 0 && messages[i].role !== 'user'; i--) {
    const message = messages[i];
    if (message.role === 'tool' && !results.has(message.name)) {
      try {
        results.set(message.name, JSON.parse(message.content));
      } catch {
        results.set(message.name, { error: 'unreadable tool result' });
      }
    }
  }
  return results;
}

/**
 * Customer messages of the current request: the latest one plus earlier ones that answered a "To book ..." question,
 * so details given over several turns are combined, while a finished booking does not leak into the next one.
 */
function bookingWindow(messages: ChatMessage[]): string[] {
  const texts: string[] = [];
  let i = messages.length - 1;
  while (i >= 0 && messages[i].role !== 'user') i--;
  for (; i >= 0; i--) {
    const message = messages[i];
    if (message.role === 'user') texts.unshift(message.content);
    else if (message.role === 'assistant' && !message.toolCalls?.length && !FLOW_PREFIX.test(message.content)) break;
  }
  return texts;
}

function lastMatch<T>(window: string[], find: (text: string) => T | undefined): T | undefined {
  for (let i = window.length - 1; i >= 0; i--) {
    const value = find(window[i]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function findService(window: string[], services: any[]) {
  return lastMatch(window, (text) => {
    const lower = text.toLowerCase();
    return services.find((s) => lower.includes(String(s.name).toLowerCase()));
  });
}

function findDate(window: string[], today: string): string | undefined {
  return lastMatch(window, (text) => {
    const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (iso) return iso[1];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return undefined;
    if (/\btomorrow\b/i.test(text)) return addDays(today, 1);
    if (/\btoday\b/i.test(text)) return today;
    return undefined;
  });
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function findTime(window: string[]): string | undefined {
  return lastMatch(window, (text) => {
    const clock = [...text.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(am|pm)?\b/gi)].pop();
    if (clock) return to24h(Number(clock[1]), Number(clock[2]), clock[3]);
    const hour = [...text.matchAll(/\b(1[0-2]|0?[1-9])\s*(am|pm)\b/gi)].pop();
    if (hour) return to24h(Number(hour[1]), 0, hour[2]);
    return undefined;
  });
}

/** Every time mentioned in `text`, in order, as HH:MM. */
function allTimes(text: string): string[] {
  const found: Array<[number, string]> = [];
  for (const m of text.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(am|pm)?\b/gi))
    found.push([m.index ?? 0, to24h(Number(m[1]), Number(m[2]), m[3])]);
  for (const m of text.matchAll(/\b(1[0-2]|0?[1-9])\s*(am|pm)\b/gi)) found.push([m.index ?? 0, to24h(Number(m[1]), 0, m[2])]);
  return found.sort((a, b) => a[0] - b[0]).map(([, time]) => time);
}

function to24h(hour: number, minute: number, meridiem?: string): string {
  let h = hour;
  if (meridiem?.toLowerCase() === 'pm' && h < 12) h += 12;
  if (meridiem?.toLowerCase() === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function findName(window: string[]): string | undefined {
  return lastMatch(window, (text) => {
    const match = text.match(/\b(?:my name is|name is|name:|this is)\s*((?:[\p{L}][\p{L}'.-]*\s*){1,4})/iu);
    if (!match) return undefined;
    const words: string[] = [];
    for (const word of match[1].trim().split(/\s+/)) {
      if (NAME_STOP_WORDS.has(word.toLowerCase())) break;
      words.push(word.replace(/[.,]+$/, ''));
    }
    return words.length ? words.join(' ') : undefined;
  });
}

function findEmail(window: string[]): string | undefined {
  return lastMatch(window, (text) => text.match(/[^\s@,;<>()]+@[^\s@,;<>()]+\.[a-z]{2,}/i)?.[0]);
}

function findPhone(window: string[]): string | undefined {
  return lastMatch(window, (text) => {
    const match =
      text.match(/(?:phone|mobile|number|tel|whatsapp)\s*(?:is|:)?\s*(\+?\d[\d\s-]{5,18}\d)/i) ?? text.match(/(\+\d[\d\s-]{6,18}\d)/);
    return match ? match[1].replace(/[\s-]/g, '') : undefined;
  });
}

function isQuestion(text: string): boolean {
  return text.includes('?') || text.trim().split(/\s+/).length >= 3;
}

function describeBusiness(info: any, question: string): string {
  if (info?.error) return `Sorry, I could not load our business details right now. ${info.error}`;
  const parts: string[] = [];
  if (HOURS_INTENT.test(question)) {
    const hours = (info.hours ?? []).map((h: any) => `${WEEKDAYS[h.weekday] ?? h.weekday} ${h.closed ? 'closed' : `${h.open}-${h.close}`}`);
    parts.push(
      hours.length ? `Our opening hours (${info.timezone}): ${hours.join(', ')}.` : 'Our opening hours have not been published yet.',
    );
  }
  if (SERVICES_INTENT.test(question)) {
    const services = (info.services ?? []).map(
      (s: any) => `${s.name}${s.price ? ` (${s.price}, ${s.durationMin} min)` : ` (${s.durationMin} min)`}`,
    );
    parts.push(services.length ? `We offer: ${services.join(', ')}.` : 'Our services have not been published yet.');
  }
  if (ADDRESS_INTENT.test(question)) {
    const addresses = (info.locations ?? []).filter((l: any) => l.address).map((l: any) => l.address);
    parts.push(addresses.length ? `You can find us at ${addresses.join('; ')}.` : 'Our address has not been published yet.');
  }
  return parts.join(' ');
}
