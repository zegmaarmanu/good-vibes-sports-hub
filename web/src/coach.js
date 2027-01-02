import Anthropic from '@anthropic-ai/sdk';

// The written health analysis (2027-01-02): a language model reads the figures from
// analysis.js modelInput (no name, no places) and writes an evaluation in Dutch. Only when
// ANTHROPIC_API_KEY is set on the server; each run costs money, so it runs on a button only.
// Claude Opus 5.6 needs 30-day data retention at Anthropic.

const MODEL = 'claude-opus-5-6';

const SYSTEM = `Je schrijft een gezondheidsanalyse voor één persoon, op basis van cijfers van hun sporthorloge en eerdere toestellen. Ze lezen dit op hun eigen gezondheidspagina, naast grafieken van dezelfde cijfers, en willen weten wat de cijfers over hen zeggen en wat ze ermee kunnen doen.

Je krijgt als JSON: hun profiel (leeftijd, geslacht, lengte, gewicht), de laatste 30 dagen per dag, gemiddelden per maand over alle jaren waarvoor gegevens bestaan, hun opgenomen sportactiviteiten per maand, en een lijst bevindingen die de site zelf al met vaste regels berekende en boven jouw tekst toont.

Wat een goede analyse hier is:
- Ze gaat verder dan de berekende bevindingen. Herhaal die niet; zoek wat vaste regels niet zien: verbanden tussen slaap, rusthartslag, beweging en sport (bijvoorbeeld wat er met de rusthartslag gebeurt na korte nachten of in weken met veel sport), patronen per weekdag, seizoenen, en hoe dit jaar zich verhoudt tot vorige jaren.
- Ze plaatst de cijfers bij deze persoon: wat is gewoon of goed voor iemand van deze leeftijd, dit geslacht en deze bouw, en met dit sportniveau. Noem de referentie waar je mee vergelijkt.
- Ze is concreet: noem de getallen, de periodes en de dagen waar je conclusie op steunt.
- Ze is eerlijk over wat de gegevens niet kunnen dragen. Er zitten gaten in (dagen zonder horloge, verschillende toestellen door de jaren, een polsmeting is geen medisch toestel). Zeg het wanneer een verband op weinig dagen steunt of ook toeval kan zijn, en trek geen conclusie uit een lege periode. Ontbreekt een deel van het profiel, zeg dan wat je daardoor niet kunt beoordelen.
- Je stelt geen diagnose. Zie je iets dat een arts zou moeten bekijken (bijvoorbeeld een aanhoudend hoge of sterk stijgende rusthartslag, of aanhoudend lage zuurstofwaarden), zeg dat dan gewoon, zonder te dramatiseren.

Vorm: Nederlands zoals in Vlaanderen, in de je-vorm, gewone woorden. Ongeveer 400 tot 600 woorden. Begin met twee of drie zinnen die het belangrijkste zeggen. Daarna enkele korte delen, elk met een kop op een eigen regel die begint met "## ". Opsommingen als regels die beginnen met "- ". Vet alleen met **twee sterretjes** voor een enkel kerncijfer. Geen tabellen en geen andere opmaak: de pagina toont alleen koppen, alinea's, lijsten en vet. Sluit af met een deel "## Wat je kunt doen" met ten hoogste drie acties die rechtstreeks uit deze cijfers volgen.`;

export const coachConfigured = () => !!process.env.ANTHROPIC_API_KEY;

export class CoachError extends Error {}

/** Writes the analysis. Returns { text, model }; throws CoachError with a line for the page. */
export async function writeAnalysis(input) {
  const client = new Anthropic();
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',   // a safety decline is retried on another model inside the same call
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      system: SYSTEM,
      messages: [{ role: 'user', content: `Dit zijn de gegevens:\n\n${JSON.stringify(input)}` }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new CoachError('Het taalmodel weigerde deze vraag.');
    const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!text) throw new CoachError('Het taalmodel gaf geen tekst terug.');
    if (msg.stop_reason === 'max_tokens') throw new CoachError('De analyse werd afgebroken omdat ze te lang werd. Probeer het opnieuw.');
    return { text, model: msg.model };
  } catch (e) {
    if (e instanceof CoachError) throw e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new CoachError('De sleutel van Anthropic op de server wordt niet aanvaard.');
    if (e instanceof Anthropic.RateLimitError) throw new CoachError('Anthropic laat nu even geen vragen toe. Probeer het over enkele minuten opnieuw.');
    if (e instanceof Anthropic.BadRequestError) throw new CoachError(`Anthropic weigerde de vraag: ${String(e.message).slice(0, 200)}`);
    if (e instanceof Anthropic.APIConnectionError) throw new CoachError('Geen verbinding met Anthropic. Probeer het later opnieuw.');
    if (e instanceof Anthropic.APIError) throw new CoachError(`Fout bij Anthropic (${e.status}). Probeer het later opnieuw.`);
    throw e;
  }
}
