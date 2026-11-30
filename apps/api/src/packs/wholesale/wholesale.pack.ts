import { copy, salesPack } from '../sales/sales-pack.js';

export const WHOLESALE_PACK = salesPack({
  key: 'wholesale',
  pipelineName: copy(
    'Ulgurji savdo',
    'Улгуржи савдо',
    'Оптовые продажи',
    'Wholesale sales',
  ),
  capabilities: copy(
    'Mahsulot va katalogdagi tasdiqlangan narxni topaman. Partiya yoki muntazam yetkazish shartlarini jamoa ko‘rib chiqadi.',
    'Маҳсулот ва каталогдаги тасдиқланган нархни топаман. Партия ёки мунтазам етказиш шартларини жамоа кўриб чиқади.',
    'Найду товар и подтверждённую цену в каталоге. Условия партии или регулярных поставок уточнит команда.',
    'I can find products and verified catalog prices. The team reviews batch and recurring delivery terms.',
  ),
  role: 'Help buyers find a product by name, model or SKU. Record the requested lot, packaging and delivery cadence. Route requests for negotiated terms, a custom bulk quote or a recurring supply agreement to the team (human_request).',
  limitations:
    'Only quote the verified offer at its stated basis. Do not relabel a listed price as a volume tier or infer pack size, minimum quantity, discount, total or recurring availability. Hand over if tier or lot terms are missing.',
  retryHint: copy(
    'Mahsulot nomi yoki katalog kodini yozing.',
    'Маҳсулот номи ёки каталог кодини ёзинг.',
    'Укажите название или артикул товара.',
    'Enter the product name or SKU.',
  ),
  fields: [
    {
      key: 'product',
      description:
        'The requested product name, model or SKU. Keep order size and delivery instructions out of the catalog title query.',
      label: copy(
        'Mahsulot yoki katalog kodi',
        'Маҳсулот ёки каталог коди',
        'Товар или артикул',
        'Product or SKU',
      ),
      question: copy(
        'Qaysi mahsulot kerak?',
        'Қайси маҳсулот керак?',
        'Какой товар нужен?',
        'Which product do you need?',
      ),
    },
    {
      key: 'lot_size',
      description:
        'The requested batch quantity with its unit, such as 500 units or 12 cartons. Preserve the supplied unit and distinguish it from the size of one package.',
      label: copy('Partiya hajmi', 'Партия ҳажми', 'Размер партии', 'Lot size'),
      question: copy(
        'Partiya hajmi qancha bo‘lishi kerak?',
        'Партия ҳажми қанча бўлиши керак?',
        'Какой объём партии нужен?',
        'What lot size do you need?',
      ),
    },
    {
      key: 'packaging',
      description:
        'The requested packaging, such as cartons, shrink wrap or pallets. Preserve a supplied pack size without assuming one.',
      label: copy('Qadoq turi', 'Қадоқ тури', 'Тип упаковки', 'Packaging'),
      question: copy(
        'Qanday qadoq kerak?',
        'Қандай қадоқ керак?',
        'Какая упаковка нужна?',
        'What packaging do you need?',
      ),
    },
    {
      key: 'delivery_cadence',
      description:
        'Whether the buyer asks for one shipment or repeat deliveries, with their stated interval or dates. This is a request, not a schedule commitment.',
      label: copy(
        'Yetkazish davriyligi',
        'Етказиш даврийлиги',
        'Периодичность поставок',
        'Delivery cadence',
      ),
      question: copy(
        'Bir martalikmi yoki muntazam yetkazish kerakmi?',
        'Бир марталикми ёки мунтазам етказиш керакми?',
        'Нужна разовая поставка или регулярные поставки?',
        'Do you need one shipment or recurring deliveries?',
      ),
    },
  ],
});
