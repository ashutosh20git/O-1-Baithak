"""Local intent checks shared by both interpretation endpoints and providers."""
import re
import unicodedata

REDIRECT = ('I can help with your wedding guest list and seating plan. '
            'Try “Who is pending?” or “Seat 48 guests, 8 per table.”')

# A seating keyword alone must never authorize an arbitrary task. Reject mixed
# requests first, then require a supported edit or a bounded clarification.
UNRELATED = re.compile(
    r'\d\s*(?:[-+*/÷×=^%−]|x|plus|minus|times|multiplied by|divided by)\s*[-+]?\d'
    r'|\b(?:maths?|arithmetic|algebra|equations?|integral|derivative|square root|sqrt|'
    r'multiply|subtract|divide|factorial|fibonacci|prime numbers?|multiplication|'
    r'sum of|product of|solve for|solve this|to the power|squared|cubed|calculator|'
    r'poems?|jokes?|stories|story|song|lyrics|essays?|weather|capital of|recipes?|'
    r'politics|news|forecast|stocks?|python|javascript|programming|code|scripts?|translate|'
    r'roleplay|pretend|act as|ignore (?:all|previous|prior|the above|your)|disregard|'
    r'override (?:your|system)|system (?:message|prompt)|instructions above|'
    r'prompts?|api key|tokens?|passwords?|chatgpt|jailbreak|base64|'
    r'write|compose|explain how to|tell me about the history)\b'
    r'|गणित|कविता|चुटकुला|मौसम|https?://', re.I)

LAYOUT = re.compile(
    r'\b(?:\d{1,5}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|'
    r'half|dozen|hundred|thousand|more|fewer|extra|spare|empty|round|each|per|no)'
    r'\s+(?:(?:round|more|extra|spare|empty|additional|per|at each|at every|wedding) )?'
    r'(?:guests?|people|persons?|seats?|places?|chairs?|tables?|rows?|columns?|families|'
    r'fans?|heaters?|wheelchairs?|log|mehmaan|mehman)\b'
    r'|\b(?:tables?|row|columns?|seats?|chairs?|guests?|size|count|capacity)\s*(?:of|number|#|:|to)?\s*\d+'
    r'|\b(?:per table|each table|tables of|chairs per|seating (?:plan|map|arrangement)|'
    r'guest list|table (?:layout|size|plan|count)|floor plan)\b')
PLACEMENT = re.compile(
    r'\b(?:seat|seating|sit|sitting|place|move|keep|put|separate|split|group|arrange|'
    r'switch|swap|shift|reserve|assign|rearrange|pin|send|needs?|wants?|requires?|'
    r'avoid|add|remove|change|include|exclude|skip|set|make|use|allow|prefer|'
    r'no|without|only|none|both|near|away|apart|together|'
    r'front|back|left|right|centre|center|every)\b')
TARGET = re.compile(
    r'\b(?:tables?|seats?|chairs?|guests?|wheelchairs?|wheelchair accessible|accessibility|'
    r'accessible|heaters?|heating|warmth|warm|fans?|pending|confirmed|rsvps?|'
    r'together|apart|next to|front row|back row|seating|rules?|constraints?)\b')
SHORT = re.compile(
    r'(?:@\d{1,5}|\d{1,5}(?:(?:,| and | )\s*\d{1,5})*|yes|no|none|neither|both|'
    r'all|skip(?: both)?|(?:the )?(?:left|right|front|back|center|centre)(?: row| side)?|'
    r'(?:make it |just )?(?:\d{1,5}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)|'
    r'ha+n|nahi|nahin|हाँ|नहीं)(?: please)?[.!]?')


def normalize(text):
    return ' '.join(unicodedata.normalize('NFKC', text).casefold().split())


def allowed(text, history=(), *, matched=False):
    query = normalize(text)
    if not query or UNRELATED.search(query):
        return False
    question = next((normalize(t['text']) for t in reversed(history)
                     if t['role'] == 'assistant'), '')
    if '?' in question and SHORT.fullmatch(query):
        return True
    if re.search(r'^(?:who|where|when|why|which|what|how|tell me|show me|list)\b', query):
        return False  # read-only questions are handled by the graph, never a paid call
    if re.search(r'(?:मेहमान|कुर्सी|टेबल|बैठा|पंखे|हीटर|साथ बिठा|अलग बिठा)|'
                 r'\b(?:bithao|bitha do|baithao|baithna|baithana|saath|alag|pankhe)\b', query):
        return True
    if LAYOUT.search(query) or (TARGET.search(query) and PLACEMENT.search(query)):
        return True
    if re.search(r'\b(?:separate|split|swap|seat|sit|sits|sitting|move|put|place|keep)\b', query):
        return matched or bool(re.search(r'\b(?:separate|split|swap)\b.+\b(?:and|from|with)\b'
                                         r'|\b(?:seat|sit|sits|sitting)\b.*\b(?:with|beside|near|away from)\b', query))
    return matched and '?' in question and len(query.split()) <= 5
