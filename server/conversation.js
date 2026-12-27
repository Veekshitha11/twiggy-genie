export function hindi(s){
  return /[\u0900-\u097f]|\b(mujhe|chahiye|dikhao|batao|haan|nahi|nahin|karo|kuch|andar|teekha|mangao|sujhao|kya|khau|mausam|lena|lao|chaiye|chahie|mujhko|khana|karna|dena|bhi|wala|milega|milega kya|kaise|khao|chahiye)\b/i.test(s)
}
const commands=new Map([
 ['हाँ','yes'],['हां','yes'],['जी हाँ','yes'],['नहीं','no'],['नही','no'],
 ['बदलो','swap'],['बदल दो','swap'],['कार्ट दिखाओ','review cart'],['कार्ट खाली करो','clear cart'],
 ['फिर से मंगाओ','reorder'],['पिछला ऑर्डर दोहराओ','reorder'],['ऑर्डर रद्द करो','cancel order'],
 ['ऑर्डर कहाँ है','track order'],['वही','same'],['दूसरा','different'],
 ['मौसम के हिसाब से क्या खाऊँ','weather suggestions'],['मौसम के हिसाब से कुछ सुझाओ','weather suggestions'],
 ['mausam ke hisab se kya khau','weather suggestions'],
 ['कुछ सुझाओ','suggest something'],['कुछ बताओ','suggest something'],['कुछ अच्छा सुझाओ','suggest something'],['क्या खाऊं','suggest something'],['kya khau','suggest something'],['kuch batao','suggest something'],['क्या खाऊँ','suggest something'],['kuch suggest karo','suggest something']
])
export function command(s){return commands.get(s.toLowerCase().replace(/[.!?। ]+$/,''))||s}
export function meal(hour=new Date(Date.now()+19800000).getUTCHours()){
  if(hour<5 || hour>=23)return ['a late-night bite','देर रात के नाश्ते','soup|idli|salad|sandwich']
  if(hour<11)return ['breakfast','नाश्ते','dosa|idli|paratha|poha']
  if(hour<16)return ['lunch','दोपहर के खाने','rice|thali|biryani|paneer']
  if(hour<19)return ['an evening snack','शाम के नाश्ते','chaat|vada|samosa|roll']
  return ['dinner','रात के खाने','paneer|dal|biryani|naan']
}
export function localize(r,hi){
  if(!hi)return r
  const s=r.text
  let text=r.hi
  if(!text && r.kind==='preview')text=r.cart.second_check?'कुल ₹2,000 से अधिक है। कृपया फिर से “हाँ” लिखें।':r.cart.requires_second_confirmation?'₹2,000 से अधिक के लिए दो बार मंज़ूरी चाहिए। पहली मंज़ूरी के लिए “हाँ” लिखें।':'क्या यह सिम्युलेटेड ऑर्डर कर दूँ? पुष्टि के लिए “हाँ” लिखें।'
  if(!text && r.kind==='ordered')text='सिम्युलेटेड ऑर्डर हो गया। कोई भुगतान नहीं हुआ।'
  if(!text && r.kind==='status')text='ऑर्डर की स्थिति — '+({PLACED:'दर्ज हुआ',ACCEPTED:'स्वीकार हुआ',PREPARING:'बन रहा है',OUT_FOR_DELIVERY:'डिलीवरी के लिए निकल गया',DELIVERED:'पहुँच गया',CANCELLED:'रद्द हुआ'}[r.order.status]||r.order.status)
  if(!text && r.kind==='declined')text='ऑर्डर नहीं किया। आपका कार्ट वैसा ही है।'
  if(!text && s.startsWith('Did you mean'))text='क्या आपको '+s.match(/₹\d+/)?.[0]+' से कम का डोसा चाहिए? रकम के साथ “से कम” लिखें।'
  if(!text && s.startsWith('Your cart has'))text='कार्ट में '+s.split('has ')[1].split('. Reply')[0]+' है। '+s.split('with ')[1].split(', “')[0].replace('up to ','अधिकतम ').replace(' total',' कुल')+' के लिए “बदलो” लिखें या “कार्ट दिखाओ” लिखें।'
  if(!text)text=[
    [/^Cart cleared/,'कार्ट खाली कर दिया।'],[/^Cancel your/,'रद्द करने के लिए फिर से “ऑर्डर रद्द करो” लिखें।'],
    [/^There is no active/,'पहले “कार्ट दिखाओ” लिखकर ऑर्डर की समीक्षा करें।'],
    [/^No previous|^There is no recent/,'कोई पिछला ऑर्डर नहीं मिला।'],
    [/^Please review/,'पहले कार्ट देखें या खाली करें।'],[/^No matching/,'आपकी शर्तों के अनुसार कोई डिश नहीं मिली। कार्ट नहीं बदला।'],
    [/^Your last order|one dish|several dishes/,'कृपया एक बार में एक डिश चुनें।'],
    [/^What dish/,'कौन सी डिश चाहिए?'],[/^Which dish/,'आप क्या खाना चाहेंगे? डिश या बजट बताइए।'],
    [/budget|total/i,'यह आपके बजट से अधिक है। कृपया कार्ट देखें।'],
    [/allerg|ingredient|restrictions/i,'आपकी खाने की पाबंदियों के अनुसार यह सुरक्षित है या नहीं, इसकी पुष्टि नहीं हो सकी।']
  ].find(([pattern])=>pattern.test(s))?.[1]
  return {...r,lang:'hi',text:text||'यह अनुरोध पूरा नहीं हो सका। कृपया कार्ट और पिछले ऑर्डर जाँचें।'}
}
