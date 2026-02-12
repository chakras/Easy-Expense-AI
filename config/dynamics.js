/**
 * Application configuration.
 * Defines expense category mappings and file upload settings.
 */

/**
 * Mapping of receipt types to expense categories.
 */
const EXPENSE_CATEGORIES = {
  meal: {
    categoryId: 'Meals',
    description: 'Meal Expense',
    displayName: 'Meals & Dining',
    icon: '🍽️',
  },
  hotel: {
    categoryId: 'Hotel',
    description: 'Hotel / Lodging Expense',
    displayName: 'Hotel & Lodging',
    icon: '🏨',
  },
  car_rental: {
    categoryId: 'CarRental',
    description: 'Car Rental Expense',
    displayName: 'Car Rental',
    icon: '🚗',
  },
  flight: {
    categoryId: 'Airfare',
    description: 'Flight / Airfare Expense',
    displayName: 'Flights & Airfare',
    icon: '✈️',
  },
};

/**
 * Supported file types for upload.
 */
const ALLOWED_FILE_TYPES = {
  mimeTypes: [
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/bmp',
    'image/tiff',
    'image/webp',
    'application/pdf',
  ],
  extensions: ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tiff', '.tif', '.webp', '.pdf'],
  maxFileSize: 10 * 1024 * 1024, // 10 MB
  maxFiles: 20,
};

module.exports = {
  EXPENSE_CATEGORIES,
  ALLOWED_FILE_TYPES,
};
