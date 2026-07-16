const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, 'data');
const BOOKINGS_PATH = path.join(DATA_DIR, 'bookings.json');
const BOOKING_DOCUMENTS_PATH = path.join(DATA_DIR, 'booking-documents.json');
const PACKAGES_PATH = path.join(DATA_DIR, 'packages.json');
const TRAVEL_AGENTS_PATH = path.join(DATA_DIR, 'travel-agents.json');
const TOURS_PATH = path.join(DATA_DIR, 'tours.json');
const USERS_PATH = path.join(__dirname, 'users.json');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DOCUMENT_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_DOCUMENT_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];
const MAX_FILES_PER_DOCUMENT_CATEGORY = 5;
const AGENT_CANCEL_REASONS = [
  "Customer's Emergency",
  'Hotel Emergency',
  'Safety concerns',
  'Insufficient bookings',
];
const CANCELLATION_FEE_RATE = 0.5;
const TOUR_CARDS_PATH = path.join(DATA_DIR, 'tour-cards.json');

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) {
      return fallback;
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function unauthorized(message) {
  const error = new Error(message);
  error.status = 401;
  return error;
}

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function notFound(message) {
  const error = new Error(message);
  error.status = 404;
  return error;
}

function conflict(message) {
  const error = new Error(message);
  error.status = 409;
  return error;
}

function forbidden(message) {
  const error = new Error(message);
  error.status = 403;
  return error;
}

function parseDurationDays(duration) {
  const match = String(duration).match(/^(\d+)/);
  return match ? Number.parseInt(match[1], 10) : 0;
}

function formatDurationLabel(durationDays) {
  return `${durationDays} days`;
}

function todayLocal() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function parseDate(value) {
  if (!value) {
    return null;
  }
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function addDaysIso(dateStr, days) {
  const date = parseDate(dateStr);
  if (!date) {
    return null;
  }
  date.setDate(date.getDate() + days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseAuthEmail(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw unauthorized('Authentication token is missing or invalid.');
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    throw unauthorized('Authentication token is missing or invalid.');
  }

  const users = readJson(USERS_PATH, {});

  for (const [email, user] of Object.entries(users)) {
    if (user.activeToken === token) {
      return email;
    }
  }

  if (token === 'mock-jwt-token-xyz-123456789') {
    return 'customer@travel.com';
  }

  throw unauthorized('Authentication token is missing or invalid.');
}

function parseAuthUser(req) {
  const email = parseAuthEmail(req);
  const users = readJson(USERS_PATH, {});
  const user = users[email];
  const role = String(user?.role ?? 'ROLE_CUSTOMER').replace('ROLE_', '');
  return { email, role };
}

function findPackage(packages, tourId, startDate, durationDays) {
  return packages.find(
    (pkg) =>
      pkg.tourId === tourId &&
      pkg.startDate === startDate &&
      pkg.durationDays === durationDays,
  );
}

function findTravelAgent(tourId) {
  const agents = readJson(TRAVEL_AGENTS_PATH, []);
  const agent = agents.find((item) => item.tourId === tourId);
  if (!agent) {
    return {
      name: 'Sarah Jenkins',
      email: 'agent@travel.com',
      phone: '+1 555-0100',
      messenger: 'https://m.me/travelagency',
    };
  }

  return {
    name: agent.name,
    email: agent.email,
    phone: agent.phone,
    messenger: agent.messenger,
  };
}

function calculateTotalPrice(tour, durationDays, mealPlan, adults, children) {
  const durationKey = formatDurationLabel(durationDays);
  const base = tour.pricing?.perPersonByDuration?.[durationKey] ?? 0;
  const supplementPerDay = tour.pricing?.mealSupplementsPerDay?.[mealPlan] ?? 0;
  const perPerson = base + supplementPerDay * durationDays;
  return perPerson * (adults + children);
}

function formatDisplayDate(dateValue) {
  return new Date(`${dateValue}T00:00:00`).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function getFreeCancellationDate(tour, startDate) {
  if (!tour.freeCancellationDaysBefore || tour.freeCancellationDaysBefore <= 0) {
    return null;
  }

  const deadline = new Date(`${startDate}T00:00:00Z`);
  deadline.setUTCDate(deadline.getUTCDate() - tour.freeCancellationDaysBefore);
  return deadline.toISOString();
}

function getFreeCancellationDateLabel(tour, startDate) {
  const iso = getFreeCancellationDate(tour, startDate);
  return iso ? iso.slice(0, 10) : null;
}

function formatTourTypeLabel(tourType) {
  if (!tourType) {
    return 'Resort';
  }

  return tourType.charAt(0) + tourType.slice(1).toLowerCase();
}

function findTourType(tourId) {
  const cards = readJson(TOUR_CARDS_PATH, []);
  const card = cards.find((item) => item.tourId === tourId);
  return card?.tourType ?? 'RESORT';
}

function deriveBookingState(booking) {
  if (booking.state === 'CANCELED') {
    return 'CANCELED';
  }

  if (booking.state === 'STARTED' || booking.state === 'FINISHED') {
    return booking.state;
  }

  const now = Date.now();
  const endDate = booking.tourEndDate
    ? new Date(
        booking.tourEndDate.includes('T')
          ? booking.tourEndDate
          : `${booking.tourEndDate}T23:59:59Z`,
      )
    : null;

  if (endDate && now > endDate.getTime()) {
    return 'FINISHED';
  }

  const startDate = booking.tourDetails?.date
    ? new Date(`${booking.tourDetails.date}T00:00:00Z`)
    : null;

  if (
    booking.state === 'CONFIRMED' &&
    startDate &&
    now >= startDate.getTime()
  ) {
    return 'STARTED';
  }

  return booking.state || 'BOOKED';
}

function normalizeDocumentsCount(value) {
  if (typeof value === 'number') {
    return value;
  }

  if (typeof value === 'string') {
    const match = value.match(/(\d+)/);
    return match ? Number.parseInt(match[1], 10) : 0;
  }

  return 0;
}

function enrichLegacyBooking(booking, tours) {
  const tour = tours.find((item) => item.id === booking.tourId);
  const durationDays = parseDurationDays(booking.tourDetails?.duration);
  const startDate = booking.tourDetails?.date;

  if (!booking.tourImageUrl) {
    booking.tourImageUrl =
      tour?.imageUrls?.[0] ??
      `https://picsum.photos/seed/${booking.tourId}/400/280`;
  }

  if (!booking.freeCancellationDate && tour && startDate) {
    booking.freeCancellationDate = getFreeCancellationDate(tour, startDate);
  }

  if (!booking.freeCancellation) {
    booking.freeCancellation = booking.freeCancellationDate
      ? booking.freeCancellationDate.slice(0, 10)
      : getFreeCancellationDateLabel(tour, startDate);
  }

  if (!booking.tourEndDate && startDate && durationDays) {
    booking.tourEndDate = addDaysIso(startDate, durationDays);
  }

  if (!booking.customerEmail) {
    booking.customerEmail = booking.userEmail ?? null;
  }

  if (!booking.tourType && booking.tourId) {
    booking.tourType = findTourType(booking.tourId);
  }

  if (booking.tourDetails) {
    booking.tourDetails.documents = normalizeDocumentsCount(
      booking.tourDetails.documents,
    );
  }

  return booking;
}

function toBookingListItemResponse(booking) {
  const state = deriveBookingState(booking);
  const documentsCount = normalizeDocumentsCount(booking.tourDetails?.documents);

  return {
    id: booking.id,
    state,
    tourId: booking.tourId ?? null,
    tourType: booking.tourType ?? findTourType(booking.tourId),
    customerEmail: booking.customerEmail ?? booking.userEmail ?? null,
    tourImageUrl: booking.tourImageUrl ?? null,
    name: booking.name,
    destination: booking.destination,
    freeCancellation: booking.freeCancellation ?? null,
    tourEndDate: booking.tourEndDate ?? null,
    tourDetails: {
      date: booking.tourDetails.date,
      duration: booking.tourDetails.duration,
      mealPlan: booking.tourDetails.mealPlan,
      guests: booking.tourDetails.guests,
      personalDetails: booking.tourDetails.personalDetails,
      totalPrice: booking.tourDetails.totalPrice,
      currency: booking.tourDetails.currency,
      documents: `${documentsCount} items`,
    },
    travelAgent: {
      name: booking.travelAgent?.name ?? null,
      email: booking.travelAgent?.email ?? null,
      phone: booking.travelAgent?.phone ?? null,
      messenger: booking.travelAgent?.messenger ?? null,
    },
    canceledBy: booking.canceledBy ?? null,
    cancelReason: booking.cancelReason ?? null,
  };
}

function isFeeApplicable(booking) {
  const freeCancellationDate = booking.freeCancellationDate ?? booking.freeCancellation;
  if (!freeCancellationDate) {
    return false;
  }

  const deadline = new Date(
    freeCancellationDate.includes('T')
      ? freeCancellationDate
      : `${freeCancellationDate}T00:00:00Z`,
  );

  return Date.now() > deadline.getTime();
}

function calculateCancellationFeeCents(booking) {
  const totalPrice = booking.tourDetails?.totalPrice;
  if (totalPrice == null) {
    return null;
  }

  return Math.round(totalPrice * CANCELLATION_FEE_RATE * 100);
}

function toCancelBookingResponse(booking, canceledBy, cancelReason, feeApplicable) {
  return {
    bookingId: booking.id,
    state: 'CANCELED',
    canceledBy,
    cancelReason,
    feeApplicable,
    cancellationFee: feeApplicable ? calculateCancellationFeeCents(booking) : null,
  };
}

function toBookingMutationResponse(booking) {
  const documentsCount = normalizeDocumentsCount(booking.tourDetails?.documents);
  const durationDays = parseDurationDays(booking.tourDetails.duration);

  return {
    bookingId: booking.id,
    state: booking.state,
    date: booking.tourDetails.date,
    durationDays,
    mealPlan: booking.tourDetails.mealPlan,
    documentsCount,
  };
}

function releaseSeats(booking) {
  const durationDays = parseDurationDays(booking.tourDetails.duration);
  const packages = readJson(PACKAGES_PATH, []);
  const tourPackage = findPackage(
    packages,
    booking.tourId,
    booking.tourDetails.date,
    durationDays,
  );

  if (!tourPackage) {
    return;
  }

  const totalGuests =
    Number(booking.tourDetails.guests?.adults ?? 0) +
    Number(booking.tourDetails.guests?.children ?? 0);
  tourPackage.bookedSeats = Math.max(0, tourPackage.bookedSeats - totalGuests);
  writeJson(PACKAGES_PATH, packages);
}

function createBooking(req) {
  const userEmail = parseAuthEmail(req);
  const body = req.body ?? {};
  const { tourId, date, duration, mealPlan, guests, personalDetails } = body;

  if (!tourId || !UUID_REGEX.test(tourId)) {
    throw badRequest(`Invalid value '${tourId ?? ''}' for field 'tourId'.`);
  }

  if (!date || !ISO_DATE_REGEX.test(date)) {
    throw badRequest(`Invalid value '${date ?? ''}' for field 'date'.`);
  }

  const durationDays = parseDurationDays(duration);
  if (!durationDays) {
    throw badRequest(`Invalid value '${duration ?? ''}' for field 'duration'.`);
  }

  if (!mealPlan) {
    throw badRequest(`Invalid value '${mealPlan ?? ''}' for field 'mealPlan'.`);
  }

  const adults = Number.parseInt(guests?.adults, 10);
  const children = Number.parseInt(guests?.children ?? 0, 10);
  const totalGuests = adults + children;

  if (!Number.isFinite(adults) || adults < 1) {
    throw badRequest('Number of adults must be at least 1.');
  }

  if (!Array.isArray(personalDetails) || personalDetails.length !== totalGuests) {
    throw badRequest('Number of personal details must match the total number of guests.');
  }

  const tours = readJson(TOURS_PATH, []);
  const tour = tours.find((item) => item.id === tourId);
  if (!tour) {
    throw notFound(`Tour with id '${tourId}' not found.`);
  }

  const packages = readJson(PACKAGES_PATH, []);
  const tourPackage = findPackage(packages, tourId, date, durationDays);
  if (!tourPackage) {
    throw badRequest('No package found for selected date and duration.');
  }

  const availableSeats = tourPackage.totalSeats - tourPackage.bookedSeats;
  if (availableSeats <= 0 || totalGuests > availableSeats) {
    throw conflict('Not enough available seats for the requested guest count.');
  }

  tourPackage.bookedSeats += totalGuests;
  writeJson(PACKAGES_PATH, packages);

  const travelAgent = findTravelAgent(tourId);
  const hotelName = tour.hotelName ?? tour.name;
  const freeCancellationDate = getFreeCancellationDate(tour, date);
  const freeCancellationLabel = getFreeCancellationDateLabel(tour, date);
  const tourEndDate = addDaysIso(date, durationDays);
  const guestText =
    totalGuests === 1
      ? '1 adult'
      : `${adults} adult${adults === 1 ? '' : 's'}${
          children > 0 ? `, ${children} child${children === 1 ? '' : 'ren'}` : ''
        }`;

  const details =
    `You have booked a tour at ${hotelName}, starting date ${formatDisplayDate(date)} ` +
    `(${formatDurationLabel(durationDays)}), ${mealPlan} for ${guestText} successfully. ` +
    `Please upload your travel documents to the booking on the "My Tours" page and wait ` +
    `for the Travel Agent to contact you.`;

  const bookingId = crypto.randomUUID();
  const bookings = readJson(BOOKINGS_PATH, []);
  bookings.push({
    id: bookingId,
    userEmail,
    customerEmail: userEmail,
    state: 'BOOKED',
    tourId,
    tourType: findTourType(tourId),
    name: tour.name,
    destination: tour.destination,
    tourImageUrl: tour.imageUrls?.[0] ?? null,
    freeCancellation: freeCancellationLabel,
    freeCancellationDate,
    tourEndDate,
    tourDetails: {
      date,
      duration: formatDurationLabel(durationDays),
      mealPlan,
      guests: { adults, children },
      personalDetails,
      totalPrice: calculateTotalPrice(tour, durationDays, mealPlan, adults, children),
      currency: tour.pricing?.currency ?? 'USD',
      documents: 0,
    },
    travelAgent,
    canceledBy: null,
    cancelReason: null,
    createdAt: new Date().toISOString(),
  });
  writeJson(BOOKINGS_PATH, bookings);

  return {
    freeCancellation: freeCancellationDate ?? date,
    details,
  };
}

function getBookings(req) {
  const { email, role } = parseAuthUser(req);
  const tours = readJson(TOURS_PATH, []);
  const bookings = readJson(BOOKINGS_PATH, []).map((booking) =>
    enrichLegacyBooking(booking, tours),
  );

  let filtered;
  if (role === 'TRAVEL_AGENT') {
    filtered = bookings.filter((booking) => booking.travelAgent?.email === email);
  } else if (role === 'CUSTOMER') {
    filtered = bookings.filter((booking) => booking.userEmail === email);
  } else {
    throw unauthorized('Only customers and travel agents can access bookings.');
  }

  return { bookings: filtered.map(toBookingListItemResponse) };
}

function cancelBooking(req, bookingId) {
  const { booking, bookings, role, email } = findAuthorizedBooking(req, bookingId);
  const state = deriveBookingState(booking);

  if (state === 'CANCELED') {
    throw conflict(`Booking ${bookingId} is already canceled`);
  }

  if (state === 'STARTED' || state === 'FINISHED') {
    throw conflict(`Booking ${bookingId} cannot be canceled in state ${state}`);
  }

  const feeApplicable = isFeeApplicable(booking);
  let cancelReason = null;

  if (role === 'CUSTOMER') {
    if (state !== 'BOOKED' && state !== 'CONFIRMED') {
      throw conflict(`Booking ${bookingId} cannot be canceled in state ${state}`);
    }
  } else if (role === 'TRAVEL_AGENT') {
    const allowedReasons = [
      'CUSTOMER_EMERGENCY',
      'HOTEL_EMERGENCY',
      'SAFETY_CONCERNS',
      'INSUFFICIENT_BOOKINGS',
    ];
    cancelReason = req.body?.cancelReason ?? null;

    if (!cancelReason || !allowedReasons.includes(cancelReason)) {
      throw badRequest(
        `Invalid cancel reason '${cancelReason ?? ''}'. Allowed values: ${allowedReasons.join(', ')}.`,
      );
    }

    if (state !== 'BOOKED' && state !== 'CONFIRMED') {
      throw conflict(`Booking ${bookingId} cannot be canceled in state ${state}`);
    }
  } else {
    throw forbidden('Only customers and travel agents can cancel bookings.');
  }

  releaseSeats(booking);
  booking.state = 'CANCELED';
  booking.canceledBy = role === 'TRAVEL_AGENT' ? 'Travel Agent' : email;
  booking.cancelReason = cancelReason ?? req.body?.cancelReason ?? null;
  if (feeApplicable) {
    booking.cancellationFee = calculateCancellationFeeCents(booking);
  }
  writeJson(BOOKINGS_PATH, bookings);

  return toCancelBookingResponse(
    booking,
    booking.canceledBy,
    booking.cancelReason,
    feeApplicable,
  );
}

function getFileExtension(fileName) {
  const dotIndex = String(fileName).lastIndexOf('.');
  if (dotIndex === -1) {
    return '';
  }

  return String(fileName).slice(dotIndex).toLowerCase();
}

function buildDocumentCategories(booking) {
  const categories = [];
  const personalDetails = booking.tourDetails?.personalDetails ?? [];

  personalDetails.forEach((guest, index) => {
    categories.push({
      id: `passport-${index}`,
      label: `Passport ${guest.firstName} ${guest.lastName}`,
      type: 'PASSPORT',
      guestIndex: index,
    });
  });

  categories.push({
    id: 'payment-confirmation',
    label: 'Payment confirmation',
    type: 'PAYMENT',
  });

  return categories;
}

function readBookingDocumentsStore() {
  return readJson(BOOKING_DOCUMENTS_PATH, {});
}

function writeBookingDocumentsStore(store) {
  writeJson(BOOKING_DOCUMENTS_PATH, store);
}

function countStoredDocuments(filesByCategory) {
  return Object.values(filesByCategory ?? {}).reduce(
    (total, files) => total + (Array.isArray(files) ? files.length : 0),
    0,
  );
}

function syncBookingDocumentsCount(booking, filesByCategory) {
  if (booking.tourDetails) {
    booking.tourDetails.documents = countStoredDocuments(filesByCategory);
  }
}

function mergeDocumentCategories(booking, filesByCategory) {
  return buildDocumentCategories(booking).map((category) => ({
    ...category,
    files: Array.isArray(filesByCategory?.[category.id])
      ? filesByCategory[category.id]
      : [],
  }));
}

function findAuthorizedBooking(req, bookingId) {
  if (!bookingId || !UUID_REGEX.test(bookingId)) {
    throw badRequest(`Invalid value '${bookingId ?? ''}' for path parameter 'id'.`);
  }

  const { email, role } = parseAuthUser(req);
  const tours = readJson(TOURS_PATH, []);
  const bookings = readJson(BOOKINGS_PATH, []);
  const booking = bookings.find((item) => item.id === bookingId);

  if (!booking) {
    throw notFound(`Booking with id '${bookingId}' not found.`);
  }

  enrichLegacyBooking(booking, tours);

  if (role === 'CUSTOMER' && booking.userEmail !== email) {
    throw unauthorized('You are not allowed to access this booking.');
  }

  if (role === 'TRAVEL_AGENT' && booking.travelAgent?.email !== email) {
    throw unauthorized('You are not allowed to access this booking.');
  }

  if (role !== 'CUSTOMER' && role !== 'TRAVEL_AGENT') {
    throw unauthorized('Only customers and travel agents can access booking documents.');
  }

  return { booking, bookings, tours, role, email };
}

function getBookingDocuments(req, bookingId) {
  const { booking } = findAuthorizedBooking(req, bookingId);
  const store = readBookingDocumentsStore();
  const filesByCategory = store[bookingId] ?? {};

  return {
    categories: mergeDocumentCategories(booking, filesByCategory),
  };
}

function validateDocumentPayload(categories, booking) {
  const expectedCategories = buildDocumentCategories(booking);
  const expectedIds = expectedCategories.map((category) => category.id);

  if (!Array.isArray(categories)) {
    throw badRequest('Field "categories" must be an array.');
  }

  if (categories.length !== expectedCategories.length) {
    throw badRequest('Document categories do not match this booking.');
  }

  const receivedIds = categories.map((category) => category.id);
  if (receivedIds.some((id, index) => id !== expectedIds[index])) {
    throw badRequest('Document categories do not match this booking.');
  }

  const sanitized = {};

  for (const category of categories) {
    if (!Array.isArray(category.files)) {
      throw badRequest(`Files for category '${category.id}' must be an array.`);
    }

    if (category.files.length > MAX_FILES_PER_DOCUMENT_CATEGORY) {
      throw badRequest(
        `You can upload up to ${MAX_FILES_PER_DOCUMENT_CATEGORY} files per document type.`,
      );
    }

    sanitized[category.id] = category.files.map((file) => {
      const name = String(file?.name ?? '').trim();
      const sizeBytes = Number.parseInt(file?.sizeBytes, 10);
      const extension = getFileExtension(name);

      if (!name) {
        throw badRequest('Document file name is required.');
      }

      if (!ALLOWED_DOCUMENT_EXTENSIONS.includes(extension)) {
        throw badRequest(
          `Unsupported file type for '${name}'. Allowed formats: PDF, JPG, JPEG, PNG.`,
        );
      }

      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
        throw badRequest(`Invalid file size for '${name}'.`);
      }

      if (sizeBytes > MAX_DOCUMENT_FILE_SIZE_BYTES) {
        throw badRequest(`Each file must be 5 MB or smaller.`);
      }

      return {
        id: file?.id && UUID_REGEX.test(file.id) ? file.id : crypto.randomUUID(),
        name,
        sizeBytes,
      };
    });
  }

  return sanitized;
}

function saveBookingDocuments(req, bookingId) {
  const { booking, bookings, role } = findAuthorizedBooking(req, bookingId);

  if (role !== 'CUSTOMER') {
    throw unauthorized('Only customers can upload booking documents.');
  }

  const state = deriveBookingState(booking);
  if (state !== 'BOOKED') {
    throw badRequest('Documents can only be uploaded while the booking is in Booked status.');
  }

  const sanitized = validateDocumentPayload(req.body?.categories, booking);
  const store = readBookingDocumentsStore();
  store[bookingId] = sanitized;
  writeBookingDocumentsStore(store);

  syncBookingDocumentsCount(booking, sanitized);
  writeJson(BOOKINGS_PATH, bookings);

  return {
    categories: mergeDocumentCategories(booking, sanitized),
  };
}

function findBookingDocumentFile(bookingId, documentId) {
  const store = readBookingDocumentsStore();
  const filesByCategory = store[bookingId] ?? {};

  for (const files of Object.values(filesByCategory)) {
    if (!Array.isArray(files)) {
      continue;
    }

    const match = files.find((file) => file.id === documentId);
    if (match) {
      return match;
    }
  }

  return null;
}

function downloadBookingDocument(req, bookingId, documentId) {
  findAuthorizedBooking(req, bookingId);
  const file = findBookingDocumentFile(bookingId, documentId);

  if (!file) {
    throw notFound(`Document with id '${documentId}' not found.`);
  }

  return file;
}

function confirmBooking(req, bookingId) {
  const { booking, bookings, role } = findAuthorizedBooking(req, bookingId);

  if (role !== 'TRAVEL_AGENT') {
    throw forbidden('Only Travel Agents can confirm bookings.');
  }

  const state = deriveBookingState(booking);
  if (state !== 'BOOKED') {
    throw conflict(
      `Booking ${bookingId} cannot be confirmed in state ${state}`,
    );
  }

  booking.state = 'CONFIRMED';
  writeJson(BOOKINGS_PATH, bookings);

  return toBookingMutationResponse(booking);
}

function editBooking(req, bookingId) {
  const { booking, bookings, role } = findAuthorizedBooking(req, bookingId);

  if (role !== 'TRAVEL_AGENT') {
    throw forbidden('Only Travel Agents can edit bookings.');
  }

  if (booking.state !== 'BOOKED') {
    throw conflict(
      `Booking ${bookingId} cannot be edited in state ${booking.state}`,
    );
  }

  const body = req.body ?? {};
  const allowedMealPlans = ['BB', 'HB', 'FB', 'AI'];

  if (body.mealPlan != null) {
    if (!allowedMealPlans.includes(body.mealPlan)) {
      throw badRequest(
        `Invalid meal plan '${body.mealPlan}'. Allowed values: BB, HB, FB, AI.`,
      );
    }
    booking.tourDetails.mealPlan = body.mealPlan;
  }

  if (body.adults != null || body.children != null) {
    const adults =
      body.adults != null
        ? Number.parseInt(body.adults, 10)
        : Number(booking.tourDetails.guests.adults);
    const children =
      body.children != null
        ? Number.parseInt(body.children, 10)
        : Number(booking.tourDetails.guests.children ?? 0);

    if (!Number.isFinite(adults) || adults < 1) {
      throw badRequest('Number of adults must be at least 1.');
    }

    if (!Number.isFinite(children) || children < 0) {
      throw badRequest('Number of children cannot be negative.');
    }

    booking.tourDetails.guests = { adults, children };
  }

  if (body.daysInTour != null) {
    const daysInTour = Number.parseInt(body.daysInTour, 10);
    if (!Number.isFinite(daysInTour) || daysInTour < 1) {
      throw badRequest(`Invalid value '${body.daysInTour}' for field 'daysInTour'.`);
    }

    booking.tourDetails.duration = formatDurationLabel(daysInTour);
    if (booking.tourDetails.date) {
      booking.tourEndDate = addDaysIso(booking.tourDetails.date, daysInTour);
    }
  }

  if (body.offlineCustomerConfirmed === true) {
    booking.offlineCustomerConfirmed = true;
    booking.offlineCustomerConfirmedAt = new Date().toISOString();
  }

  writeJson(BOOKINGS_PATH, bookings);

  return toBookingMutationResponse(booking);
}

function registerBookingRoutes(app, apiPrefix) {
  app.get(`${apiPrefix}/bookings`, (req, res) => {
    try {
      res.json(getBookings(req));
    } catch (error) {
      const status = error.status || 500;
      res.status(status).json({
        status,
        message: error.message || 'Internal server error',
      });
    }
  });

  app.post(`${apiPrefix}/bookings`, (req, res) => {
    try {
      const result = createBooking(req);
      res.status(201).json(result);
    } catch (error) {
      const status = error.status || 500;
      res.status(status).json({
        status,
        message: error.message || 'Internal server error',
      });
    }
  });

  app.post(`${apiPrefix}/bookings/:id/cancel`, (req, res) => {
    try {
      res.json(cancelBooking(req, req.params.id));
    } catch (error) {
      const status = error.status || 500;
      res.status(status).json({
        status,
        message: error.message || 'Internal server error',
      });
    }
  });

  app.post(`${apiPrefix}/bookings/:id/confirm`, (req, res) => {
    try {
      res.json(confirmBooking(req, req.params.id));
    } catch (error) {
      const status = error.status || 500;
      res.status(status).json({
        status,
        message: error.message || 'Internal server error',
      });
    }
  });

  app.post(`${apiPrefix}/bookings/:id/edit`, (req, res) => {
    try {
      res.json(editBooking(req, req.params.id));
    } catch (error) {
      const status = error.status || 500;
      res.status(status).json({
        status,
        message: error.message || 'Internal server error',
      });
    }
  });
}

function getPackagesForTour(tourId) {
  return readJson(PACKAGES_PATH, []).filter((pkg) => pkg.tourId === tourId);
}

module.exports = {
  registerBookingRoutes,
  getPackagesForTour,
};
