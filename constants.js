'use strict';

const CATEGORIES = Object.freeze([
  'Bottom',
  'Top',
  'Night Suit',
  'Pair',
  'Bottle',
]);

const BOTTLE_TYPES = Object.freeze([
  'Elephant',
  'Sheep',
  'Panda',
  'Mug',
  'Tumbler',
  'Coffee Mug',
  '250 ml',
  'School Bottle',
]);

const SIZE_OPTIONS = Object.freeze([
  '1 Year',
  '2 Years',
  '3 Years',
  '4 Years',
  '5 Years',
  '6 Years',
  '7 Years',
  '8 Years',
  '9 Years',
  '10 Years',
]);

const PAYMENT_MODES = Object.freeze([
  'UPI',
  'Cash',
  'Card',
]);

const DISCOUNT_TYPES = Object.freeze([
  'amount',
  'percent',
]);

const DEFAULT_SETTINGS = Object.freeze({
  stall_name: 'Mizzy Kids Essentials',
  event_name: 'Clothes | Water Bottles | Lunch Boxes | Ethnic Wear',
  phone: '8758449262',
  website: 'www.themizzy.com',
  instagram: '@HEYMIZZY',
  address: '',
  invoice_prefix: 'INV',
  footer_note: 'Thank you for shopping with Mizzy Kids Essentials!',
  currency_symbol: '₹',
  pdf_currency_label: 'Rs.',
});

module.exports = {
  CATEGORIES,
  BOTTLE_TYPES,
  SIZE_OPTIONS,
  PAYMENT_MODES,
  DISCOUNT_TYPES,
  DEFAULT_SETTINGS,
};
