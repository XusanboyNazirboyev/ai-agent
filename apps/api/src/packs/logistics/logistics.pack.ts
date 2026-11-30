import { copy, salesPack } from '../sales/sales-pack.js';

export const LOGISTICS_PACK = salesPack({
  key: 'logistics',
  pipelineName: copy(
    'Logistika va yuk tashish',
    'Логистика ва юк ташиш',
    'Логистика и перевозки',
    'Logistics and freight',
  ),
  capabilities: copy(
    'Yuk yo‘nalishi va o‘lchamlarini yozib olaman. Tashish narxi uchun so‘rovni jamoaga uzataman.',
    'Юк йўналиши ва ўлчамларини ёзиб оламан. Ташиш нархи учун сўровни жамоага узатаман.',
    'Уточню маршрут и размеры груза и передам команде запрос на расчёт перевозки.',
    'I can collect shipment details and send a freight quote request to the team.',
  ),
  role: 'Find advertised freight services by service name or mode. Collect pickup, destination, cargo kind, weight, dimensions and dispatch time. Route shipment quotes, vehicle acceptance, pickup commitments and delivery promises to the team (human_request).',
  limitations:
    'A listed service price is not a route quote. Never infer weight units, volumetric weight, customs clearance, cargo eligibility, carrier availability, transit time or transport charges. Do not confirm a pickup or delivery.',
  retryHint: copy(
    'Tashish xizmati yoki transport turini yozing.',
    'Ташиш хизмати ёки транспорт турини ёзинг.',
    'Укажите название услуги или вид транспорта.',
    'Enter the freight service or mode of transport.',
  ),
  fields: [
    {
      key: 'freight_service',
      description:
        'The advertised service or transport mode named by the buyer. Keep cities, weight and other shipment details out of the catalog title query.',
      label: copy(
        'Tashish xizmati',
        'Ташиш хизмати',
        'Услуга перевозки',
        'Freight service',
      ),
      question: copy(
        'Qanday tashish xizmati kerak?',
        'Қандай ташиш хизмати керак?',
        'Какая услуга перевозки нужна?',
        'What freight service do you need?',
      ),
    },
    {
      key: 'pickup_location',
      description:
        'The shipment origin stated by the customer. Do not confuse it with the destination.',
      label: copy(
        'Yuk olinadigan joy',
        'Юк олинадиган жой',
        'Место отправления',
        'Pickup location',
      ),
      question: copy(
        'Yuk qayerdan olinadi?',
        'Юк қаердан олинади?',
        'Откуда забрать груз?',
        'Where is the pickup?',
      ),
    },
    {
      key: 'dropoff_location',
      description: 'The delivery destination stated by the customer.',
      label: copy(
        'Yuk yetkaziladigan joy',
        'Юк етказиладиган жой',
        'Место доставки',
        'Delivery destination',
      ),
      question: copy(
        'Yuk qayerga yetkaziladi?',
        'Юк қаерга етказилади?',
        'Куда доставить груз?',
        'Where should the shipment go?',
      ),
    },
    {
      key: 'cargo_type',
      description:
        'The cargo contents, packaging and declared handling needs. Do not infer that this cargo can be transported.',
      label: copy('Yuk turi', 'Юк тури', 'Тип груза', 'Cargo type'),
      question: copy(
        'Qanday yuk tashiladi?',
        'Қандай юк ташилади?',
        'Что за груз нужно перевезти?',
        'What are you shipping?',
      ),
    },
    {
      key: 'cargo_weight',
      description:
        'The stated weight and its unit, including whether it is per package or total if specified. Never convert or infer units.',
      label: copy('Yuk og‘irligi', 'Юк оғирлиги', 'Вес груза', 'Cargo weight'),
      question: copy(
        'Yukning og‘irligi qancha?',
        'Юкнинг оғирлиги қанча?',
        'Сколько весит груз?',
        'How much does the shipment weigh?',
      ),
    },
    {
      key: 'cargo_dimensions',
      description:
        'The dimensions, units and package count as provided. Do not derive a volume or volumetric weight.',
      label: copy(
        'Yuk o‘lchamlari',
        'Юк ўлчамлари',
        'Габариты груза',
        'Cargo dimensions',
      ),
      question: copy(
        'Yukning o‘lchamlari qanday?',
        'Юкнинг ўлчамлари қандай?',
        'Какие габариты у груза?',
        'What are the cargo dimensions?',
      ),
    },
    {
      key: 'dispatch_time',
      description:
        'The dispatch date, time or window the customer wants. This is a preference, not a commitment.',
      label: copy(
        'Jo‘natish vaqti',
        'Жўнатиш вақти',
        'Время отправки',
        'Dispatch time',
      ),
      question: copy(
        'Yuk qachon jo‘natilishi kerak?',
        'Юк қачон жўнатилиши керак?',
        'Когда нужно отправить груз?',
        'When does the shipment need to leave?',
      ),
    },
  ],
});
