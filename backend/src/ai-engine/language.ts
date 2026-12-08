/**
 * Language handling for customer conversations: detect the language a customer writes in, choose the reply language
 * from the AI employee's configured languages, and translate the few fixed messages the backend itself sends.
 * Free-form replies are written by the model, which is told the reply language in its instructions.
 */

const SCRIPTS: Array<[RegExp, string[]]> = [
  [/\p{Script=Devanagari}/u, ['hi', 'mr', 'ne']],
  [/\p{Script=Bengali}/u, ['bn', 'as']],
  [/\p{Script=Tamil}/u, ['ta']],
  [/\p{Script=Telugu}/u, ['te']],
  [/\p{Script=Gujarati}/u, ['gu']],
  [/\p{Script=Gurmukhi}/u, ['pa']],
  [/\p{Script=Kannada}/u, ['kn']],
  [/\p{Script=Malayalam}/u, ['ml']],
  [/\p{Script=Oriya}/u, ['or']],
  [/\p{Script=Arabic}/u, ['ar', 'ur', 'fa']],
  [/\p{Script=Hebrew}/u, ['he']],
  [/\p{Script=Thai}/u, ['th']],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, ['ja']],
  [/\p{Script=Hangul}/u, ['ko']],
  [/\p{Script=Han}/u, ['zh', 'ja']],
  [/\p{Script=Cyrillic}/u, ['ru', 'uk', 'bg', 'sr']],
  [/\p{Script=Greek}/u, ['el']],
];

/** Frequent words that tell Latin-script languages apart (including Hindi written in Latin script). */
const LATIN_WORDS: Record<string, string[]> = {
  en: [
    'the',
    'is',
    'are',
    'you',
    'i',
    'my',
    'to',
    'and',
    'what',
    'can',
    'please',
    'want',
    'book',
    'appointment',
    'hello',
    'hi',
    'thanks',
    'do',
    'have',
    'how',
    'when',
    'open',
  ],
  es: [
    'el',
    'la',
    'los',
    'las',
    'es',
    'que',
    'de',
    'y',
    'quiero',
    'una',
    'cita',
    'hola',
    'gracias',
    'por',
    'favor',
    'cuánto',
    'cuando',
    'horario',
    'mañana',
    'reservar',
    'puedo',
    'para',
  ],
  fr: [
    'le',
    'la',
    'les',
    'est',
    'je',
    'vous',
    'et',
    'un',
    'une',
    'rendez-vous',
    'bonjour',
    'merci',
    'pour',
    'voudrais',
    'combien',
    'quand',
    'demain',
    'réserver',
    'avec',
    'pas',
  ],
  de: [
    'der',
    'die',
    'das',
    'ist',
    'ich',
    'sie',
    'und',
    'ein',
    'eine',
    'termin',
    'hallo',
    'danke',
    'bitte',
    'möchte',
    'wie',
    'viel',
    'wann',
    'morgen',
    'buchen',
    'nicht',
    'mit',
  ],
  pt: [
    'o',
    'a',
    'os',
    'as',
    'é',
    'eu',
    'você',
    'e',
    'um',
    'uma',
    'consulta',
    'olá',
    'obrigado',
    'obrigada',
    'por',
    'favor',
    'quanto',
    'quando',
    'amanhã',
    'agendar',
    'quero',
    'não',
  ],
  it: [
    'il',
    'lo',
    'la',
    'è',
    'io',
    'e',
    'un',
    'una',
    'appuntamento',
    'ciao',
    'grazie',
    'per',
    'favore',
    'quanto',
    'quando',
    'domani',
    'prenotare',
    'vorrei',
    'non',
  ],
  hi: [
    'hai',
    'hain',
    'kya',
    'mujhe',
    'mera',
    'meri',
    'aap',
    'nahi',
    'nahin',
    'karna',
    'chahiye',
    'kab',
    'kitna',
    'kitne',
    'kal',
    'aaj',
    'namaste',
    'dhanyavad',
    'shukriya',
    'haan',
    'ji',
    'ko',
    'se',
    'ka',
    'ki',
  ],
};

/** Best guess of the language of `text` (ISO 639-1), or undefined when unsure. `candidates` breaks script ties. */
export function detectLanguage(text: string, candidates: string[] = []): string | undefined {
  const primary = candidates.map(primaryTag);
  for (const [script, languages] of SCRIPTS) {
    if (!script.test(text)) continue;
    // A script shared by several languages: prefer one the business supports, else the most common one.
    return languages.find((l) => primary.includes(l)) ?? languages[0];
  }
  const words = text.toLowerCase().match(/[\p{L}-]+/gu) ?? [];
  if (!words.length) return undefined;
  let best: string | undefined;
  let bestScore = 0;
  for (const [language, list] of Object.entries(LATIN_WORDS)) {
    const score = words.filter((w) => list.includes(w)).length;
    if (score > bestScore) {
      best = language;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : undefined;
}

export function primaryTag(language: string): string {
  return language.toLowerCase().split('-')[0];
}

/** The reply language: the customer's language when the business supports it, otherwise its first language. */
export function chooseReplyLanguage(detected: string | undefined, supported: string[] | null | undefined): string {
  const languages = supported?.length ? supported : ['en'];
  if (detected) {
    const match = languages.find((l) => primaryTag(l) === primaryTag(detected));
    if (match) return match;
  }
  return languages[0];
}

const NAMES: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  it: 'Italian',
  ar: 'Arabic',
  bn: 'Bengali',
  ta: 'Tamil',
  te: 'Telugu',
  mr: 'Marathi',
  gu: 'Gujarati',
  pa: 'Punjabi',
  kn: 'Kannada',
  ml: 'Malayalam',
  ur: 'Urdu',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  ru: 'Russian',
  nl: 'Dutch',
  tr: 'Turkish',
};

export function languageName(language: string): string {
  return NAMES[primaryTag(language)] ?? language;
}

/** Messages the backend sends itself (not written by the model). */
export type FixedMessage = 'handover' | 'fallback' | 'unavailable' | 'medical';

const FIXED: Record<string, Record<FixedMessage, string>> = {
  en: {
    handover: 'A team member will respond shortly.',
    fallback: 'Sorry, I could not complete that request. A team member will follow up with you.',
    unavailable: 'AI employee is unavailable',
    medical:
      'I can help with administrative information, services, hours, and appointments. Please contact a qualified clinician for medical advice.',
  },
  hi: {
    handover: 'हमारी टीम का कोई सदस्य जल्द ही आपको जवाब देगा।',
    fallback: 'क्षमा करें, मैं यह अनुरोध पूरा नहीं कर सका। हमारी टीम का कोई सदस्य आपसे संपर्क करेगा।',
    unavailable: 'AI सहायक अभी उपलब्ध नहीं है।',
    medical: 'मैं सेवाओं, समय और अपॉइंटमेंट से जुड़ी जानकारी में मदद कर सकता हूँ। चिकित्सा सलाह के लिए कृपया किसी योग्य डॉक्टर से संपर्क करें।',
  },
  es: {
    handover: 'Un miembro del equipo le responderá en breve.',
    fallback: 'Lo siento, no pude completar esa solicitud. Un miembro del equipo se pondrá en contacto con usted.',
    unavailable: 'El asistente de IA no está disponible.',
    medical:
      'Puedo ayudarle con información administrativa, servicios, horarios y citas. Para consejo médico, consulte a un profesional sanitario cualificado.',
  },
  fr: {
    handover: "Un membre de l'équipe vous répondra sous peu.",
    fallback: "Désolé, je n'ai pas pu traiter cette demande. Un membre de l'équipe vous recontactera.",
    unavailable: "L'assistant IA n'est pas disponible.",
    medical:
      'Je peux vous aider pour les informations administratives, les services, les horaires et les rendez-vous. Pour un avis médical, consultez un professionnel de santé qualifié.',
  },
  de: {
    handover: 'Ein Teammitglied wird Ihnen in Kürze antworten.',
    fallback: 'Entschuldigung, ich konnte diese Anfrage nicht abschließen. Ein Teammitglied wird sich bei Ihnen melden.',
    unavailable: 'Der KI-Assistent ist nicht verfügbar.',
    medical:
      'Ich helfe gerne bei organisatorischen Fragen, Leistungen, Öffnungszeiten und Terminen. Für medizinischen Rat wenden Sie sich bitte an eine qualifizierte Fachkraft.',
  },
  pt: {
    handover: 'Um membro da equipe responderá em breve.',
    fallback: 'Desculpe, não consegui concluir esse pedido. Um membro da equipe entrará em contato.',
    unavailable: 'O assistente de IA não está disponível.',
    medical:
      'Posso ajudar com informações administrativas, serviços, horários e agendamentos. Para orientação médica, consulte um profissional de saúde qualificado.',
  },
  ar: {
    handover: 'سيرد عليك أحد أعضاء الفريق قريبًا.',
    fallback: 'عذرًا، لم أتمكن من إكمال هذا الطلب. سيتواصل معك أحد أعضاء الفريق.',
    unavailable: 'مساعد الذكاء الاصطناعي غير متاح.',
    medical: 'يمكنني المساعدة في المعلومات الإدارية والخدمات وأوقات العمل والمواعيد. للحصول على استشارة طبية، يرجى مراجعة طبيب مختص.',
  },
};

/** A fixed message in `language`, falling back to English. */
export function fixedMessage(kind: FixedMessage, language: string | undefined): string {
  return (FIXED[primaryTag(language ?? 'en')] ?? FIXED.en)[kind];
}

/** A customer asking for a person, in the languages above. */
export const HANDOVER_REQUEST =
  /\b(human|agent|representative|real person|staff member|humano|persona real|agente|humain|conseiller|mensch|mitarbeiter|atendente|insaan|insan)\b|इंसान|मानव|व्यक्ति से बात|एजेंट|موظف|إنسان|شخص حقيقي/iu;

/** Medical topics an administrative assistant must not advise on (healthcare businesses). */
export const MEDICAL_TOPIC =
  /diagnos|medication|medicine|symptom|triage|treatment|diagnóstico|medicamento|síntoma|sintoma|tratamiento|tratamento|médicament|symptôme|traitement|medikament|behandlung|दवा|इलाज|लक्षण|निदान|تشخيص|دواء|أعراض|علاج/iu;
