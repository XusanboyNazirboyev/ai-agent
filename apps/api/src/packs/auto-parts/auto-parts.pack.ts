import { copy, salesPack } from '../sales/sales-pack.js';

export const AUTO_PARTS_PACK = salesPack({
  key: 'auto-parts',
  pipelineName: copy(
    'Avto ehtiyot qismlari savdosi',
    'Авто эҳтиёт қисмлари савдоси',
    'Продажа автозапчастей',
    'Auto parts sales',
  ),
  capabilities: copy(
    'Detalni nomi yoki kodi bo‘yicha topaman. Moslikni katalog tasdiqlasa aytaman, aks holda mutaxassisga uzataman.',
    'Детални номи ёки коди бўйича топаман. Мосликни каталог тасдиқласа айтаман, акс ҳолда мутахассисга узатаман.',
    'Найду деталь по названию или артикулу. Сообщу совместимость по каталогу или передам запрос специалисту.',
    'I can find parts by name or code and report catalog-listed fitment or refer it to a specialist.',
  ),
  role: 'Look up a part by the exact SKU or OEM code when supplied, otherwise by its name. Keep vehicle make, model, year and variant as buyer requirements. Route technical substitutions, installation advice and manual fitment requests to the team (human_request).',
  limitations:
    'State fitment only if the seller catalog explicitly matches the part and the requested make, model, year and any required variant. A title hit or matching code alone does not prove fitment. If evidence is absent, ask for missing vehicle details or hand over.',
  retryHint: copy(
    'Detal nomi, SKU yoki OEM kodini yozing.',
    'Детал номи, SKU ёки OEM кодини ёзинг.',
    'Укажите название детали, артикул или OEM-номер.',
    'Enter the part name, SKU or OEM code.',
  ),
  fields: [
    {
      key: 'part',
      description:
        'The part name or exact SKU/OEM code. Use a supplied code as the search phrase. Do not append vehicle details or remove punctuation or leading zeroes from the code.',
      label: copy(
        'Detal yoki uning kodi',
        'Детал ёки унинг коди',
        'Деталь или её код',
        'Part or part code',
      ),
      question: copy(
        'Qaysi detal kerak? Kodi bo‘lsa, yozing.',
        'Қайси детал керак? Коди бўлса, ёзинг.',
        'Какая деталь нужна? Укажите код, если он есть.',
        'Which part do you need? Include its code if you have it.',
      ),
    },
    {
      key: 'vehicle_make',
      description:
        'The vehicle make as stated by the customer. Do not infer it from the requested part.',
      label: copy(
        'Avtomobil markasi',
        'Автомобиль маркаси',
        'Марка автомобиля',
        'Vehicle make',
      ),
      question: copy(
        'Avtomobil markasi nima?',
        'Автомобиль маркаси нима?',
        'Какая марка автомобиля?',
        'What is the vehicle make?',
      ),
    },
    {
      key: 'vehicle_model',
      description: 'The vehicle model as stated by the customer.',
      label: copy(
        'Avtomobil modeli',
        'Автомобиль модели',
        'Модель автомобиля',
        'Vehicle model',
      ),
      question: copy(
        'Avtomobil modeli nima?',
        'Автомобиль модели нима?',
        'Какая модель автомобиля?',
        'What is the vehicle model?',
      ),
    },
    {
      key: 'vehicle_year',
      description:
        'The vehicle model year or year range stated by the customer. Do not assume a year or treat it as a compatibility fact.',
      label: copy(
        'Avtomobil yili',
        'Автомобиль йили',
        'Год автомобиля',
        'Vehicle year',
      ),
      question: copy(
        'Avtomobil nechanchi yilgi?',
        'Автомобиль нечанчи йилги?',
        'Какого года автомобиль?',
        'What year is the vehicle?',
      ),
    },
    {
      key: 'vehicle_variant',
      description:
        'The engine code, trim, drivetrain or other vehicle variant supplied by the customer. Do not request a VIN for general catalog search.',
      label: copy(
        'Avtomobil varianti',
        'Автомобиль варианти',
        'Модификация автомобиля',
        'Vehicle variant',
      ),
      question: copy(
        'Dvigatel kodi yoki modifikatsiyasi ma’lummi?',
        'Двигатель коди ёки модификацияси маълумми?',
        'Известны код двигателя или модификация?',
        'Do you know the engine code or variant?',
      ),
    },
  ],
});
