import { copy, salesPack } from '../sales/sales-pack.js';

export const CONSTRUCTION_MATERIALS_PACK = salesPack({
  key: 'construction-materials',
  pipelineName: copy(
    'Qurilish materiallari savdosi',
    'Қурилиш материаллари савдоси',
    'Продажа стройматериалов',
    'Construction material sales',
  ),
  capabilities: copy(
    'Qurilish materiallarini katalogdan topaman. Yetkazish yoki hisob-kitob kerak bo‘lsa, so‘rovingizni jamoaga uzataman.',
    'Қурилиш материалларини каталогдан топаман. Етказиш ёки ҳисоб-китоб керак бўлса, сўровингизни жамоага узатаман.',
    'Найду стройматериалы в каталоге. Запрос на доставку или расчёт передам команде.',
    'I can find building materials in the catalog and pass delivery or estimate requests to the team.',
  ),
  role: 'Help find materials by type, grade, model or SKU. Keep the requested quantity, its unit and delivery area on the lead. Route requests for a project estimate, quantity conversion, freight quote or delivery commitment to the team (human_request).',
  limitations:
    'Use the catalog’s exact sale unit when verified. Never treat a price per bag, piece, area or volume as interchangeable. Do not calculate coverage, totals, delivery cost or arrival dates. If the requested unit and catalog unit cannot be matched, ask or hand over.',
  retryHint: copy(
    'Material nomi, markasi yoki katalog kodini yozing.',
    'Материал номи, маркаси ёки каталог кодини ёзинг.',
    'Укажите название, марку или артикул материала.',
    'Enter the material name, grade or SKU.',
  ),
  fields: [
    {
      key: 'material',
      description:
        'The material, grade, exact product name or SKU. Exclude delivery area and requested quantity from the catalog search phrase.',
      label: copy(
        'Material yoki markasi',
        'Материал ёки маркаси',
        'Материал или марка',
        'Material or grade',
      ),
      question: copy(
        'Qaysi qurilish materiali kerak?',
        'Қайси қурилиш материали керак?',
        'Какой строительный материал нужен?',
        'Which building material do you need?',
      ),
    },
    {
      key: 'requested_quantity',
      description:
        'The quantity requested by the customer. Preserve the decimal, range or estimate as stated. Do not convert, floor, or round.',
      label: copy(
        'So‘ralgan miqdor',
        'Сўралган миқдор',
        'Запрошенное количество',
        'Requested quantity',
      ),
      question: copy(
        'Qancha kerak?',
        'Қанча керак?',
        'Сколько нужно?',
        'How much do you need?',
      ),
    },
    {
      key: 'requested_unit',
      description:
        'The unit the customer used, such as pieces, bags, kg, tonnes, m² or m³. Keep it separate from quantity and do not assume a unit.',
      label: copy(
        'O‘lchov birligi',
        'Ўлчов бирлиги',
        'Единица измерения',
        'Requested unit',
      ),
      question: copy(
        'Miqdor qaysi birlikda?',
        'Миқдор қайси бирликда?',
        'В какой единице указано количество?',
        'What unit is that quantity in?',
      ),
    },
    {
      key: 'delivery_area',
      description:
        'The destination city or district, if stated by the customer.',
      label: copy(
        'Yetkazish hududi',
        'Етказиш ҳудуди',
        'Район доставки',
        'Delivery area',
      ),
      question: copy(
        'Qaysi shahar yoki tumanga yetkazish kerak?',
        'Қайси шаҳар ёки туманга етказиш керак?',
        'В какой город или район нужна доставка?',
        'Which city or district needs delivery?',
      ),
    },
  ],
});
