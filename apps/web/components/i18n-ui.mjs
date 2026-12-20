// Interface copy for the planner shell, guest pages and messages.
// English, Hindi and Gujarati. Keys missing from a language fall back to English.
export const uiLanguages = { en: 'English', hi: 'हिन्दी', gu: 'ગુજરાતી' };

const dict = {
  en: {
    Events: 'Events', Assistant: 'Assistant', Guests: 'Guests', Invites: 'Invites', Venue: 'Venue', Rules: 'Rules',
    Review: 'Review', Social: 'Social', Catering: 'Catering', 'Day plan': 'Day plan', Live: 'Live', Print: 'Print',
    Sharing: 'Sharing', History: 'History', Actions: 'Actions', 'Wedding overview': 'Wedding overview',
    Undo: 'Undo', Redo: 'Redo', 'Review changes': 'Review changes', 'Arrange seating': 'Arrange seating',
    'Repair seating': 'Repair seating', confirmed: 'confirmed', seated: 'seated', issue: 'issue', issues: 'issues',
    'Add function': 'Add function', Offline: 'Offline', waiting: 'waiting',
    // Guest page
    welcome: 'Welcome', yourSeat: 'Your seat', table: 'Table', chair: 'Chair', tablemates: 'At your table',
    notSeated: 'Your seat will appear here once the family finalises the seating.',
    rsvpTitle: 'Will you join us?', attending: 'Attending', notAttending: 'Not attending', meal: 'Meal preference',
    familyMembers: 'Family members coming with you', addPerson: 'Add person', name: 'Name', child: 'Child',
    sendReply: 'Send reply', replySaved: 'Thank you! Your reply has been saved.',
    checkIn: "I've arrived — check me in", checkedIn: 'You are checked in. Enjoy the celebration!',
    route: 'Walk from the entrance to your table', see3d: 'See your seat in 3D', follow3d: 'Follow the glowing path from the entrance',
    family3d: 'Your family here', seeFrom: 'See from my chair', fromChair: 'The view from your chair', dragLook: 'Drag to look around', back3d: 'Back to my seat',
    sharePic: 'Share picture', savePic: 'Save picture', turnLeft: 'left', turnRight: 'right', onLeft: 'on your left', onRight: 'on your right', ahead: 'straight ahead',
    stepEnter: 'Come in through the {name}', stepTurnAfter: 'After about {m} m, turn {side}', stepTurn: 'Turn {side}', stepPass: 'Pass the {name} {side}', stepArrive: '{table} is {side} · chair {chair}', close: 'Close', request: 'Seating request', requestHint: 'For example: please seat me with my cousin Priya',
    sendRequest: 'Send request', requestSent: 'Request sent to the family.', photos: 'Share your photos',
    upload: 'Upload photos', uploaded: 'Photos uploaded. Thank you!', dinnerAt: 'Dinner opens for your table at',
    notFound: 'This invitation link is not valid. Please ask the family for a new one.', loading: 'Loading your invitation…',
    veg: 'Vegetarian', jain: 'Jain', nonveg: 'Non-vegetarian', swaminarayan: 'Swaminarayan (no onion or garlic)',
    offlineNote: 'You are offline. Your reply will be sent when you reconnect.',
    // WhatsApp
    inviteMessage: 'Namaste {name} 🙏 You are invited to {wedding}. Please confirm which functions you will attend and your meal preference here: {link}',
    nudgeMessage: 'Namaste {name} 🙏 A gentle reminder to confirm your attendance for {wedding}: {link}',
    seatMessage: 'Namaste {name} 🙏 Your seat at {wedding}: {table}, chair {chair}. Your map and tablemates are here: {link}',
    familyMessage: 'Namaste {family} family 🙏 You are invited to {wedding}. Each of you has a personal link to reply and choose a meal:',
    familySeatMessage: 'Namaste {family} family 🙏 Your seats at {wedding}. Tap your own link for the map:',
    yourNeeds: 'Anything we should know?', needWheelchair: 'Wheelchair access', needWarm: 'A warm seat (I feel the cold)',
    needHighchair: 'A highchair for a baby', needOther: 'Anything else (optional)',
    waveMessage: 'Namaste {name} 🍽️ Dinner is now open for {table}. Please make your way to the buffet.',
  },
  hi: {
    Events: 'कार्यक्रम', Assistant: 'सहायक', Guests: 'मेहमान', Invites: 'निमंत्रण', Venue: 'स्थान', Rules: 'नियम',
    Review: 'समीक्षा', Social: 'मेल-जोल', Catering: 'भोजन', 'Day plan': 'दिन की योजना', Live: 'लाइव', Print: 'प्रिंट',
    Sharing: 'साझा करें', History: 'इतिहास', Actions: 'क्रियाएँ', 'Wedding overview': 'शादी का सारांश',
    Undo: 'पूर्ववत', Redo: 'फिर से करें', 'Review changes': 'बदलाव देखें', 'Arrange seating': 'बैठक व्यवस्था बनाएँ',
    'Repair seating': 'बैठक सुधारें', confirmed: 'पुष्ट', seated: 'बैठे', issue: 'समस्या', issues: 'समस्याएँ',
    'Add function': 'समारोह जोड़ें', Offline: 'ऑफ़लाइन', waiting: 'प्रतीक्षा में',
    welcome: 'स्वागत है', yourSeat: 'आपकी सीट', table: 'टेबल', chair: 'कुर्सी', tablemates: 'आपकी टेबल पर',
    notSeated: 'परिवार द्वारा बैठक तय होने के बाद आपकी सीट यहाँ दिखेगी।',
    rsvpTitle: 'क्या आप शामिल होंगे?', attending: 'आऊँगा/आऊँगी', notAttending: 'नहीं आ पाऊँगा/पाऊँगी', meal: 'भोजन पसंद',
    familyMembers: 'आपके साथ आने वाले परिवारजन', addPerson: 'व्यक्ति जोड़ें', name: 'नाम', child: 'बच्चा',
    sendReply: 'जवाब भेजें', replySaved: 'धन्यवाद! आपका जवाब सहेज लिया गया है।',
    checkIn: 'मैं पहुँच गया/गई — चेक-इन करें', checkedIn: 'आपका चेक-इन हो गया है। समारोह का आनंद लें!',
    route: 'प्रवेश द्वार से अपनी टेबल तक का रास्ता', see3d: 'अपनी सीट 3D में देखें', follow3d: 'प्रवेश द्वार से चमकते रास्ते पर चलें',
    family3d: 'यहाँ आपका परिवार', seeFrom: 'मेरी कुर्सी से देखें', fromChair: 'आपकी कुर्सी से दृश्य', dragLook: 'चारों ओर देखने के लिए खींचें', back3d: 'मेरी सीट पर वापस',
    sharePic: 'तस्वीर भेजें', savePic: 'तस्वीर सहेजें', turnLeft: 'बाएँ', turnRight: 'दाएँ', onLeft: 'बाईं ओर', onRight: 'दाईं ओर', ahead: 'सीधे सामने',
    stepEnter: '{name} से अंदर आएँ', stepTurnAfter: 'लगभग {m} मीटर बाद {side} मुड़ें', stepTurn: '{side} मुड़ें', stepPass: '{name} को {side} छोड़ते हुए आगे बढ़ें', stepArrive: '{table} {side} है · कुर्सी {chair}', close: 'बंद करें', request: 'बैठने का अनुरोध', requestHint: 'उदाहरण: मुझे मेरी चचेरी बहन प्रिया के साथ बैठाएँ',
    sendRequest: 'अनुरोध भेजें', requestSent: 'अनुरोध परिवार को भेज दिया गया।', photos: 'अपनी तस्वीरें साझा करें',
    upload: 'तस्वीरें अपलोड करें', uploaded: 'तस्वीरें अपलोड हो गईं। धन्यवाद!', dinnerAt: 'आपकी टेबल के लिए भोजन शुरू होगा',
    notFound: 'यह निमंत्रण लिंक मान्य नहीं है। कृपया परिवार से नया लिंक माँगें।', loading: 'आपका निमंत्रण खुल रहा है…',
    veg: 'शाकाहारी', jain: 'जैन', nonveg: 'मांसाहारी', swaminarayan: 'स्वामीनारायण (बिना प्याज़-लहसुन)',
    offlineNote: 'आप ऑफ़लाइन हैं। कनेक्शन लौटने पर आपका जवाब भेजा जाएगा।',
    inviteMessage: 'नमस्ते {name} 🙏 आपको {wedding} में सादर आमंत्रित किया जाता है। कृपया यहाँ बताएँ कि आप किन समारोहों में आएँगे और आपकी भोजन पसंद क्या है: {link}',
    nudgeMessage: 'नमस्ते {name} 🙏 {wedding} के लिए अपनी उपस्थिति की पुष्टि करने का विनम्र अनुरोध: {link}',
    seatMessage: 'नमस्ते {name} 🙏 {wedding} में आपकी सीट: {table}, कुर्सी {chair}। नक्शा और आपकी टेबल के साथी यहाँ देखें: {link}',
    familyMessage: 'नमस्ते {family} परिवार 🙏 आपको {wedding} में सादर आमंत्रित किया जाता है। हर सदस्य का अपना लिंक है, जवाब देने और भोजन चुनने के लिए:',
    familySeatMessage: 'नमस्ते {family} परिवार 🙏 {wedding} में आपकी सीटें। नक्शे के लिए अपना लिंक खोलें:',
    yourNeeds: 'क्या हमें कुछ जानना चाहिए?', needWheelchair: 'व्हीलचेयर की सुविधा', needWarm: 'गर्म जगह (मुझे ठंड लगती है)',
    needHighchair: 'बच्चे के लिए हाईचेयर', needOther: 'कुछ और (वैकल्पिक)',
    waveMessage: 'नमस्ते {name} 🍽️ {table} के लिए भोजन शुरू हो गया है। कृपया भोजन स्थल पर पधारें।',
  },
  gu: {
    Events: 'પ્રસંગો', Assistant: 'સહાયક', Guests: 'મહેમાનો', Invites: 'આમંત્રણ', Venue: 'સ્થળ', Rules: 'નિયમો',
    Review: 'સમીક્ષા', Social: 'મેળાપ', Catering: 'ભોજન', 'Day plan': 'દિવસની યોજના', Live: 'લાઇવ', Print: 'પ્રિન્ટ',
    Sharing: 'શેર કરો', History: 'ઇતિહાસ', Actions: 'ક્રિયાઓ', 'Wedding overview': 'લગ્નનો સારાંશ',
    Undo: 'પૂર્વવત્', Redo: 'ફરી કરો', 'Review changes': 'ફેરફારો જુઓ', 'Arrange seating': 'બેઠક ગોઠવો',
    'Repair seating': 'બેઠક સુધારો', confirmed: 'પુષ્ટ', seated: 'બેઠા', issue: 'સમસ્યા', issues: 'સમસ્યાઓ',
    'Add function': 'પ્રસંગ ઉમેરો', Offline: 'ઑફલાઇન', waiting: 'રાહ જુએ છે',
    welcome: 'સ્વાગત છે', yourSeat: 'તમારી બેઠક', table: 'ટેબલ', chair: 'ખુરશી', tablemates: 'તમારા ટેબલ પર',
    notSeated: 'પરિવાર બેઠક નક્કી કરે પછી તમારી બેઠક અહીં દેખાશે.',
    rsvpTitle: 'શું તમે પધારશો?', attending: 'હાજર રહીશ', notAttending: 'હાજર નહીં રહી શકું', meal: 'ભોજન પસંદગી',
    familyMembers: 'તમારી સાથે આવનાર પરિવારજનો', addPerson: 'વ્યક્તિ ઉમેરો', name: 'નામ', child: 'બાળક',
    sendReply: 'જવાબ મોકલો', replySaved: 'આભાર! તમારો જવાબ સાચવી લેવાયો છે.',
    checkIn: 'હું પહોંચી ગયો/ગઈ — ચેક-ઇન કરો', checkedIn: 'તમારું ચેક-ઇન થઈ ગયું છે. પ્રસંગનો આનંદ માણો!',
    route: 'પ્રવેશદ્વારથી તમારા ટેબલ સુધીનો રસ્તો', see3d: 'તમારી બેઠક 3D માં જુઓ', follow3d: 'પ્રવેશદ્વારથી ચમકતા રસ્તે ચાલો',
    family3d: 'અહીં તમારો પરિવાર', seeFrom: 'મારી ખુરશી પરથી જુઓ', fromChair: 'તમારી ખુરશી પરથી દૃશ્ય', dragLook: 'આસપાસ જોવા માટે ખેંચો', back3d: 'મારી બેઠક પર પાછા',
    sharePic: 'ચિત્ર મોકલો', savePic: 'ચિત્ર સાચવો', turnLeft: 'ડાબે', turnRight: 'જમણે', onLeft: 'ડાબી બાજુ', onRight: 'જમણી બાજુ', ahead: 'સીધું સામે',
    stepEnter: '{name} થી અંદર આવો', stepTurnAfter: 'લગભગ {m} મીટર પછી {side} વળો', stepTurn: '{side} વળો', stepPass: '{name} ને {side} રાખીને આગળ વધો', stepArrive: '{table} {side} છે · ખુરશી {chair}', close: 'બંધ કરો', request: 'બેઠક વિનંતી', requestHint: 'ઉદાહરણ: મને મારી પિતરાઈ પ્રિયા સાથે બેસાડજો',
    sendRequest: 'વિનંતી મોકલો', requestSent: 'વિનંતી પરિવારને મોકલાઈ ગઈ.', photos: 'તમારા ફોટા શેર કરો',
    upload: 'ફોટા અપલોડ કરો', uploaded: 'ફોટા અપલોડ થઈ ગયા. આભાર!', dinnerAt: 'તમારા ટેબલ માટે ભોજન શરૂ થશે',
    notFound: 'આ આમંત્રણ લિંક માન્ય નથી. કૃપા કરીને પરિવાર પાસેથી નવી લિંક માંગો.', loading: 'તમારું આમંત્રણ ખુલી રહ્યું છે…',
    veg: 'શાકાહારી', jain: 'જૈન', nonveg: 'માંસાહારી', swaminarayan: 'સ્વામિનારાયણ (ડુંગળી-લસણ વગર)',
    offlineNote: 'તમે ઑફલાઇન છો. જોડાણ પાછું આવતાં તમારો જવાબ મોકલાશે.',
    inviteMessage: 'નમસ્તે {name} 🙏 {wedding} માં આપને ભાવભીનું આમંત્રણ છે. કૃપા કરી અહીં જણાવો કે આપ કયા પ્રસંગોમાં પધારશો અને આપની ભોજન પસંદગી: {link}',
    nudgeMessage: 'નમસ્તે {name} 🙏 {wedding} માટે આપની હાજરીની પુષ્ટિ કરવા નમ્ર વિનંતી: {link}',
    seatMessage: 'નમસ્તે {name} 🙏 {wedding} માં આપની બેઠક: {table}, ખુરશી {chair}. નકશો અને ટેબલના સાથીઓ અહીં: {link}',
    familyMessage: 'નમસ્તે {family} પરિવાર 🙏 {wedding} માં આપને ભાવભીનું આમંત્રણ છે. દરેક સભ્યની પોતાની લિંક છે, જવાબ આપવા અને ભોજન પસંદ કરવા:',
    familySeatMessage: 'નમસ્તે {family} પરિવાર 🙏 {wedding} માં આપની બેઠકો. નકશા માટે પોતાની લિંક ખોલો:',
    yourNeeds: 'અમને કંઈ જણાવવું છે?', needWheelchair: 'વ્હીલચેર સુવિધા', needWarm: 'ગરમ જગ્યા (મને ઠંડી લાગે છે)',
    needHighchair: 'બાળક માટે હાઇચેર', needOther: 'બીજું કંઈ (વૈકલ્પિક)',
    waveMessage: 'નમસ્તે {name} 🍽️ {table} માટે ભોજન શરૂ થઈ ગયું છે. કૃપા કરી ભોજન સ્થળે પધારો.',
  },
};

export function translate(lang, key, values = {}) {
  const text = dict[lang]?.[key] ?? dict.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? '');
}

export const storedLanguage = () => {
  try { const v = localStorage.getItem('baithak-ui-language'); return dict[v] ? v : 'en'; } catch { return 'en'; }
};
export const saveLanguage = lang => { try { localStorage.setItem('baithak-ui-language', lang); } catch {} };

// Which English keys each language still lacks (they fall back to English). Checked by test.
export function missingKeys() {
  return Object.fromEntries(Object.keys(uiLanguages).filter(l => l !== 'en')
    .map(l => [l, Object.keys(dict.en).filter(k => !Object.hasOwn(dict[l] || {}, k))]));
}
