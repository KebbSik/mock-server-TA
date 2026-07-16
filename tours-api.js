const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, 'data');
const REVIEWS_PATH = path.join(DATA_DIR, 'reviews.json');
const BOOKINGS_PATH = path.join(DATA_DIR, 'bookings.json');
const TOURS_PATH = path.join(DATA_DIR, 'tours.json');
const TOUR_CARDS_PATH = path.join(DATA_DIR, 'tour-cards.json');
const USERS_PATH = path.join(__dirname, 'users.json');
const DEFAULT_RANGE_DAYS = 90;
const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 10;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readJson(fileName) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, fileName), 'utf8'));
}

const tourCards = readJson('tour-cards.json');
const tours = readJson('tours.json');
const destinations = readJson('destinations.json');

function readReviewsStore() {
  return JSON.parse(fs.readFileSync(REVIEWS_PATH, 'utf8'));
}

function writeReviewsStore(data) {
  fs.writeFileSync(REVIEWS_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function readBookingsStore() {
  return readJsonFile(BOOKINGS_PATH, []);
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) {
      return fallback;
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

const toursById = new Map(tours.map((tour) => [tour.id, tour]));

function isUuid(value) {
  return UUID_REGEX.test(value);
}

function parseDate(value) {
  if (!value) {
    return null;
  }
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function todayLocal() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function getFreeCancellationDeadline(tour, startDate) {
  if (!tour?.freeCancellationDaysBefore || tour.freeCancellationDaysBefore <= 0) {
    return null;
  }

  const deadline = parseDate(startDate);
  if (!deadline) {
    return null;
  }

  deadline.setDate(deadline.getDate() - tour.freeCancellationDaysBefore);
  return deadline;
}

function isFreeCancellationAvailable(tour, startDate) {
  const deadline = getFreeCancellationDeadline(tour, startDate);
  if (!deadline) {
    return false;
  }

  return deadline >= todayLocal();
}

function formatFreeCancellationLabel(date) {
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
  });
}

function enrichTourCard(card) {
  const tour = toursById.get(card.tourId);
  if (!tour || !isFreeCancellationAvailable(tour, card.startDate)) {
    return { ...card, freeCancellationUntil: null };
  }

  const deadline = getFreeCancellationDeadline(tour, card.startDate);
  return {
    ...card,
    freeCancellationUntil: formatFreeCancellationLabel(deadline),
  };
}

function parseIntParam(value, fallback) {
  if (value == null || value === '') {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    throw badRequest(`Invalid value '${value}'. Expected integer.`);
  }
  return parsed;
}

function parseNullableIntParam(value) {
  if (value == null || value === '') {
    return null;
  }
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    throw badRequest(`Invalid value '${value}'. Expected integer.`);
  }
  return parsed;
}

function parseDateParam(value, fallback) {
  if (value == null || value === '') {
    return fallback;
  }
  const parsed = parseDate(value);
  if (!parsed) {
    throw badRequest(
      `Invalid value '${value}' for query parameter. Expected date format (YYYY-MM-DD).`,
    );
  }
  return parsed;
}

function parseSortBy(value) {
  if (value == null || value === '') {
    return null;
  }
  const normalized = value.trim().toUpperCase();
  const allowed = ['RATING_DESC', 'RATING_ASC', 'PRICE_DESC', 'PRICE_ASC'];
  if (!allowed.includes(normalized)) {
    throw badRequest(
      `Invalid value '${value}' for query parameter 'sortBy'. Allowed values: RATING_DESC, RATING_ASC, PRICE_DESC, PRICE_ASC.`,
    );
  }
  return normalized;
}

function parseReviewSortBy(value) {
  const normalized = (value || 'RATING_DESC').trim().toUpperCase();
  const allowed = ['RATING_DESC', 'RATING_ASC', 'NEWEST', 'OLDEST'];
  if (!allowed.includes(normalized)) {
    throw badRequest(
      `Invalid value '${value}' for query parameter 'sortBy'. Allowed values: RATING_DESC, RATING_ASC, NEWEST, OLDEST.`,
    );
  }
  return normalized;
}

function parseDurationList(values) {
  if (!values || values.length === 0) {
    return [];
  }
  const allowed = ['1-3', '4-7', '8-12', '13+'];
  return values.map((value) => {
    if (!allowed.includes(value)) {
      throw badRequest(
        `Invalid value '${value}' for parameter 'duration'. Allowed values: 1-3, 4-7, 8-12, 13+.`,
      );
    }
    return value;
  });
}

function parseEnumList(values, allowed, paramName) {
  if (!values || values.length === 0) {
    return [];
  }
  return values.map((value) => {
    if (!allowed.includes(value)) {
      throw badRequest(
        `Invalid value '${value}' for parameter '${paramName}'. Allowed values: ${allowed.join(', ')}.`,
      );
    }
    return value;
  });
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

function unauthorized(message) {
  const error = new Error(message);
  error.status = 401;
  return error;
}

function forbidden(message) {
  const error = new Error(message);
  error.status = 403;
  return error;
}

function conflict(message) {
  const error = new Error(message);
  error.status = 409;
  return error;
}

function parseAuthUser(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw unauthorized('Authentication token is missing or invalid.');
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    throw unauthorized('Authentication token is missing or invalid.');
  }

  const users = readJsonFile(USERS_PATH, {});

  for (const [email, user] of Object.entries(users)) {
    if (user.activeToken === token) {
      const role = String(user.role ?? 'CUSTOMER').replace('ROLE_', '');
      const firstName = user.firstName ?? (user.name || '').trim().split(/\s+/)[0] ?? '';
      const lastName =
        user.lastName ??
        (user.name || '').trim().split(/\s+/).slice(1).join(' ') ??
        '';
      return {
        email,
        role,
        authorName: `${firstName} ${lastName}`.trim() || email,
      };
    }
  }

  if (token === 'mock-jwt-token-xyz-123456789') {
    return {
      email: 'customer@travel.com',
      role: 'CUSTOMER',
      authorName: 'John Doe',
    };
  }

  throw unauthorized('Authentication token is missing or invalid.');
}

function deriveBookingState(booking) {
  if (booking.state === 'CANCELED') {
    return 'CANCELED';
  }

  if (booking.state === 'STARTED' || booking.state === 'FINISHED') {
    return booking.state;
  }

  const today = todayLocal();
  const endDate = parseDate(booking.tourEndDate);
  if (endDate && today > endDate) {
    return 'FINISHED';
  }

  const startDate = parseDate(booking.tourDetails?.date);
  if (booking.state === 'CONFIRMED' && startDate && today >= startDate) {
    return 'STARTED';
  }

  return booking.state;
}

function hasEligibleBookingForFeedback(email, tourId) {
  return readBookingsStore().some((booking) => {
    if (booking.userEmail !== email || booking.tourId !== tourId) {
      return false;
    }

    const state = deriveBookingState(booking);
    return state === 'STARTED' || state === 'FINISHED';
  });
}

function validateFeedbackPayload(body) {
  const rating = Number.parseInt(body?.rating, 10);
  const text = body?.text == null ? null : String(body.text).trim();

  if (Number.isNaN(rating) || rating < 1 || rating > 5) {
    throw badRequest('rating must be between 1 and 5');
  }

  if (rating <= 3 && (!text || text.length === 0)) {
    throw badRequest('text comment is required for ratings 1-3');
  }

  if (text && text.length > 500) {
    throw badRequest('text comment must not exceed 500 characters');
  }

  return { rating, text: text || null };
}

function formatTodayIso() {
  return formatDate(todayLocal());
}

function recalculateTourRating(tourId) {
  const reviews = readReviewsStore().filter((review) => review.tourId === tourId);
  const count = reviews.length;
  const average =
    count === 0
      ? 0
      : Math.round(
          (reviews.reduce((sum, review) => sum + review.rate, 0) / count) * 100,
        ) / 100;

  const toursData = readJsonFile(TOURS_PATH, []);
  const tourIndex = toursData.findIndex((tour) => tour.id === tourId);
  if (tourIndex >= 0) {
    toursData[tourIndex] = {
      ...toursData[tourIndex],
      rating: average,
      reviewCount: count,
    };
    writeJsonFile(TOURS_PATH, toursData);
    toursById.set(tourId, toursData[tourIndex]);
  }

  const cardsData = readJsonFile(TOUR_CARDS_PATH, []);
  let cardsChanged = false;
  const updatedCards = cardsData.map((card) => {
    if (card.tourId !== tourId) {
      return card;
    }
    cardsChanged = true;
    return {
      ...card,
      rating: average,
      reviewsCount: count,
    };
  });

  if (cardsChanged) {
    writeJsonFile(TOUR_CARDS_PATH, updatedCards);
  }

  return { average, count };
}

function submitTourFeedback(req, tourId) {
  if (!isUuid(tourId)) {
    throw badRequest(
      `Invalid value '${tourId}' for path parameter 'id'. Expected UUID format.`,
    );
  }

  if (!toursById.has(tourId)) {
    throw notFound(`Tour with id '${tourId}' not found.`);
  }

  const user = parseAuthUser(req);
  if (!hasEligibleBookingForFeedback(user.email, tourId)) {
    throw forbidden(
      'Feedback can only be submitted for tours with a started or finished booking.',
    );
  }

  const { rating, text } = validateFeedbackPayload(req.body ?? {});
  const reviews = readReviewsStore();
  const duplicate = reviews.find(
    (review) => review.tourId === tourId && review.userEmail === user.email,
  );

  if (duplicate) {
    throw conflict('Feedback for this tour has already been submitted.');
  }

  const review = {
    tourId,
    reviewId: `rev-${crypto.randomUUID()}`,
    userEmail: user.email,
    authorName: user.authorName,
    createdAt: formatTodayIso(),
    rate: rating,
    reviewContent: text ?? '',
  };

  reviews.push(review);
  writeReviewsStore(reviews);
  recalculateTourRating(tourId);

  return {
    message: 'Feedback submitted successfully.',
  };
}

function updateTourFeedback(req, tourId, reviewId) {
  if (!isUuid(tourId)) {
    throw badRequest(
      `Invalid value '${tourId}' for path parameter 'id'. Expected UUID format.`,
    );
  }

  if (!reviewId) {
    throw badRequest(
      `Invalid value '${reviewId ?? ''}' for path parameter 'reviewId'.`,
    );
  }

  if (!toursById.has(tourId)) {
    throw notFound(`Tour with id '${tourId}' not found.`);
  }

  const user = parseAuthUser(req);
  if (!hasEligibleBookingForFeedback(user.email, tourId)) {
    throw forbidden(
      'Feedback can only be updated for tours with a started or finished booking.',
    );
  }

  const { rating, text } = validateFeedbackPayload(req.body ?? {});
  const reviews = readReviewsStore();
  const reviewIndex = reviews.findIndex(
    (review) => review.tourId === tourId && review.reviewId === reviewId,
  );

  if (reviewIndex < 0) {
    throw notFound('Feedback not found for this tour.');
  }

  if (reviews[reviewIndex].userEmail !== user.email) {
    throw forbidden('You are not allowed to update this feedback.');
  }

  reviews[reviewIndex] = {
    ...reviews[reviewIndex],
    rate: rating,
    reviewContent: text ?? '',
  };

  writeReviewsStore(reviews);
  recalculateTourRating(tourId);

  return {
    message: 'Feedback was successfully updated!',
  };
}

function getMultiValueQuery(query, key) {
  if (!query) {
    return [];
  }
  const raw = query[key];
  if (raw == null) {
    return [];
  }
  return Array.isArray(raw) ? raw : [raw];
}

function filterByDestination(card, destination) {
  if (!destination || destination.trim() === '') {
    return true;
  }
  return destination === card.destination;
}

function filterByDuration(card, durationFilters) {
  if (!durationFilters.length) {
    return true;
  }
  const days = card.durationDays;
  if (days == null) {
    return false;
  }
  return durationFilters.some((range) => {
    switch (range) {
      case '1-3':
        return days >= 1 && days <= 3;
      case '4-7':
        return days >= 4 && days <= 7;
      case '8-12':
        return days >= 8 && days <= 12;
      case '13+':
        return days >= 13;
      default:
        return false;
    }
  });
}

function filterByMealPlan(card, mealPlans) {
  if (!mealPlans.length) {
    return true;
  }
  return (
    Array.isArray(card.mealPlans) &&
    card.mealPlans.some((plan) => mealPlans.includes(plan))
  );
}

function filterByTourType(card, tourTypes) {
  if (!tourTypes.length) {
    return true;
  }
  return card.tourType != null && tourTypes.includes(card.tourType);
}

function filterByAdults(card, adults) {
  return adults == null || (card.availableAdults != null && card.availableAdults >= adults);
}

function filterByChildren(card, children) {
  return (
    children == null ||
    (card.availableChildren != null && card.availableChildren >= children)
  );
}

function sortCards(cards, sortBy) {
  const effective = sortBy || 'RATING_DESC';
  const sorted = [...cards];

  switch (effective) {
    case 'RATING_ASC':
      return sorted.sort((a, b) => (a.rating ?? -1) - (b.rating ?? -1));
    case 'PRICE_DESC':
      return sorted.sort(
        (a, b) => (b.pricePerPerson ?? -1) - (a.pricePerPerson ?? -1),
      );
    case 'PRICE_ASC':
      return sorted.sort(
        (a, b) => (a.pricePerPerson ?? Number.MAX_SAFE_INTEGER) -
          (b.pricePerPerson ?? Number.MAX_SAFE_INTEGER),
      );
    case 'RATING_DESC':
    default:
      return sorted.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
  }
}

function searchAvailableTours(query) {
  const hasExplicitDateFrom =
    query.startDateFrom != null && query.startDateFrom !== '';
  const hasExplicitDateTo =
    query.startDateTo != null && query.startDateTo !== '';
  const applyDateFilter = hasExplicitDateFrom || hasExplicitDateTo;

  let startDateFrom;
  let startDateTo;
  if (applyDateFilter) {
    const today = todayLocal();
    startDateFrom = parseDateParam(query.startDateFrom, today);
    startDateTo = parseDateParam(
      query.startDateTo,
      new Date(
        startDateFrom.getFullYear(),
        startDateFrom.getMonth(),
        startDateFrom.getDate() + DEFAULT_RANGE_DAYS,
      ),
    );
  }

  const destination =
    query.destination && query.destination.trim() !== ''
      ? query.destination.trim()
      : null;
  const duration = parseDurationList(getMultiValueQuery(query, 'duration'));
  const mealPlan = parseEnumList(
    getMultiValueQuery(query, 'mealPlan'),
    ['BB', 'HB', 'FB', 'AI'],
    'mealPlan',
  );
  const tourType = parseEnumList(
    getMultiValueQuery(query, 'tourType'),
    ['RESORT', 'CRUISE', 'HIKE'],
    'tourType',
  );
  const adults = parseNullableIntParam(query.adults);
  const children = parseNullableIntParam(query.children);
  const sortBy = parseSortBy(query.sortBy);
  const page = parseIntParam(query.page, DEFAULT_PAGE);
  const pageSize = parseIntParam(query.pageSize, DEFAULT_PAGE_SIZE);

  const filtered = tourCards
    .filter((card) => card.status === 'AVAILABLE')
    .filter((card) => {
      if (!applyDateFilter) {
        return true;
      }
      const cardDate = parseDate(card.startDate);
      if (!cardDate) {
        return false;
      }
      return cardDate >= startDateFrom && cardDate <= startDateTo;
    })
    .filter((card) => filterByDestination(card, destination))
    .filter((card) => filterByDuration(card, duration))
    .filter((card) => filterByMealPlan(card, mealPlan))
    .filter((card) => filterByTourType(card, tourType))
    .filter((card) => filterByAdults(card, adults))
    .filter((card) => filterByChildren(card, children));

  const sorted = sortCards(filtered, sortBy);
  const totalItems = sorted.length;
  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize);
  const pageItems = sorted.slice((page - 1) * pageSize, page * pageSize);

  return {
    tours: pageItems.map(enrichTourCard),
    page,
    pageSize,
    totalPages,
    totalItems,
  };
}

function searchDestinations(queryParam) {
  if (!queryParam || queryParam.trim().length < 3) {
    throw badRequest("Parameter 'destination' must be at least 3 characters long.");
  }

  const normalizedQuery = queryParam.trim().toLowerCase();
  return {
    destinations: destinations.filter((destination) =>
      destination.toLowerCase().includes(normalizedQuery),
    ),
  };
}

function getTourDetails(tourId) {
  if (!isUuid(tourId)) {
    throw badRequest(
      `Invalid value '${tourId}' for path parameter 'id'. Expected UUID format.`,
    );
  }

  const tour = toursById.get(tourId);
  if (!tour) {
    throw notFound(`Tour with id '${tourId}' not found.`);
  }

  const { packages: _packages, ...details } = tour;
  return details;
}

function sortReviews(items, sortBy) {
  const sorted = [...items];
  switch (sortBy) {
    case 'NEWEST':
      return sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    case 'OLDEST':
      return sorted.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    case 'RATING_ASC':
      return sorted.sort((a, b) => a.rate - b.rate);
    case 'RATING_DESC':
    default:
      return sorted.sort((a, b) => b.rate - a.rate);
  }
}

function getTourReviews(tourId, query) {
  if (!isUuid(tourId)) {
    throw badRequest(
      `Invalid value '${tourId}' for path parameter 'id'. Expected UUID format.`,
    );
  }

  if (!toursById.has(tourId)) {
    throw notFound(`Tour with id '${tourId}' not found.`);
  }

  const page = parseIntParam(query.page, 1);
  const pageSize = parseIntParam(query.pageSize, 4);
  const sortBy = parseReviewSortBy(query.sortBy);

  const reviews = readReviewsStore();
  const tourReviews = reviews.filter((review) => review.tourId === tourId);
  const sorted = sortReviews(tourReviews, sortBy);
  const totalItems = sorted.length;
  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize);

  if (page > Math.max(1, totalPages)) {
    throw badRequest(`Page ${page} exceeds total pages ${Math.max(1, totalPages)}.`);
  }

  const pageItems = sorted.slice((page - 1) * pageSize, page * pageSize).map(
    (review) => ({
      reviewId: review.reviewId,
      authorName: review.authorName,
      authorImageUrl: review.authorImageUrl,
      createdAt: review.createdAt,
      rate: review.rate,
      reviewContent: review.reviewContent,
    }),
  );

  return {
    reviews: pageItems,
    page,
    pageSize,
    totalPages,
    totalItems,
  };
}

function registerTourRoutes(app, apiPrefix) {
  app.get(`${apiPrefix}/tours/available`, (req, res) => {
    try {
      res.json(searchAvailableTours(req.query));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get(`${apiPrefix}/tours/destinations`, (req, res) => {
    try {
      res.json(searchDestinations(req.query.destination));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get(`${apiPrefix}/tours/:id/reviews`, (req, res) => {
    try {
      res.json(getTourReviews(req.params.id, req.query));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post(`${apiPrefix}/tours/:id/reviews`, (req, res) => {
    try {
      res.status(201).json(submitTourFeedback(req, req.params.id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.put(`${apiPrefix}/tours/:id/reviews/:reviewId`, (req, res) => {
    try {
      res.json(updateTourFeedback(req, req.params.id, req.params.reviewId));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get(`${apiPrefix}/tours/:id`, (req, res) => {
    try {
      res.json(getTourDetails(req.params.id));
    } catch (error) {
      sendError(res, error);
    }
  });
}

function sendError(res, error) {
  const status = error.status || 500;
  res.status(status).json({
    status,
    message: error.message || 'Internal server error',
  });
}

module.exports = {
  registerTourRoutes,
};
