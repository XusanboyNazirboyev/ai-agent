import { copy, salesPack } from '../sales/sales-pack.js';

export const EVENT_RENTAL_PACK = salesPack({
  key: 'event-rental',
  pipelineName: copy(
    'Tadbir jihozlari ijarasi',
    'Тадбир жиҳозлари ижараси',
    'Прокат оборудования для мероприятий',
    'Event equipment rental',
  ),
  capabilities: copy(
    'Tadbir jihozlarini katalogdan topaman. Bandlikni sana bo‘yicha tekshiraman yoki so‘rovingizni jamoaga uzataman.',
    'Тадбир жиҳозларини каталогдан топаман. Бандликни сана бўйича текшираман ёки сўровингизни жамоага узатаман.',
    'Найду оборудование в каталоге. Проверю наличие на нужную дату или передам запрос команде.',
    'I can find rental equipment and check a dated offer or send the request to the team.',
  ),
  role: 'Find listed event equipment. Capture the event date, venue, guest count and requested quantity. Route reservation, change, cancellation, setup quote and multi-day rental requests to the team (human_request).',
  limitations:
    'Use check_availability only on an offer for the exact item and date. Confirm quantity only when that offer has enough verified stock. Hand over for missing evidence or a date range. Do not confirm reservations, setup or capacity.',
  retryHint: copy(
    'Kerakli jihoz yoki katalogdagi to‘plam nomini yozing.',
    'Керакли жиҳоз ёки каталогдаги тўплам номини ёзинг.',
    'Укажите оборудование или название комплекта из каталога.',
    'Enter the equipment or a package name from the catalog.',
  ),
  fields: [
    {
      key: 'equipment',
      description:
        'An equipment type, listed package or SKU. Keep event date, location and guest count out of the title query.',
      label: copy(
        'Kerakli jihoz',
        'Керакли жиҳоз',
        'Оборудование',
        'Requested equipment',
      ),
      question: copy(
        'Tadbirga qanday jihoz kerak?',
        'Тадбирга қандай жиҳоз керак?',
        'Какое оборудование нужно для мероприятия?',
        'What equipment do you need for the event?',
      ),
    },
    {
      key: 'event_date',
      description:
        'The event date, time or range as stated. Keep any uncertainty and never assume a year or convert a preference into a reservation.',
      label: copy(
        'Tadbir sanasi',
        'Тадбир санаси',
        'Дата мероприятия',
        'Event date',
      ),
      question: copy(
        'Tadbir qachon bo‘ladi?',
        'Тадбир қачон бўлади?',
        'Когда состоится мероприятие?',
        'When is the event?',
      ),
    },
    {
      key: 'event_location',
      description: 'The venue, city or district specified for the event.',
      label: copy(
        'Tadbir manzili',
        'Тадбир манзили',
        'Место мероприятия',
        'Event venue',
      ),
      question: copy(
        'Tadbir qayerda bo‘ladi?',
        'Тадбир қаерда бўлади?',
        'Где состоится мероприятие?',
        'Where is the event?',
      ),
    },
    {
      key: 'guest_count',
      description:
        'The guest count or range stated by the customer. This is not the equipment quantity or a verified capacity.',
      label: copy(
        'Mehmonlar soni',
        'Меҳмонлар сони',
        'Число гостей',
        'Guest count',
      ),
      question: copy(
        'Nechta mehmon kutilmoqda?',
        'Нечта меҳмон кутилмоқда?',
        'Сколько гостей ожидается?',
        'How many guests do you expect?',
      ),
    },
    {
      key: 'equipment_quantity',
      description:
        'The requested equipment count, including counts by type when given. Never derive it from guest count.',
      label: copy(
        'Jihozlar soni',
        'Жиҳозлар сони',
        'Количество оборудования',
        'Equipment quantity',
      ),
      question: copy(
        'Har bir jihozdan nechta kerak?',
        'Ҳар бир жиҳоздан нечта керак?',
        'Сколько единиц каждого вида нужно?',
        'How many of each item do you need?',
      ),
    },
  ],
});
