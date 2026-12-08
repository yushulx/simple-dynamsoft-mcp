/*
 * AAMVA issuer identification numbers and per-jurisdiction samples.
 *
 * Extracted from the Codepool driver-licence generator, which is the published
 * reference for these payloads; keep the two in step rather than editing one.
 *
 * Columns: code, name, iin, country, sample city, sample postal code, licence
 * number pattern. In the pattern `#` is a digit, `A` an uppercase letter and
 * `X` either. IINs are the ones AAMVA assigns
 * (https://aamva.org/identity/issuer-identification-numbers-(iin)).
 */

export const JURISDICTIONS = [
  ["AL", "Alabama", "636033", "USA", "Birmingham", "35201", "#######"],
  ["AK", "Alaska", "636059", "USA", "Anchorage", "99501", "#######"],
  ["AZ", "Arizona", "636026", "USA", "Phoenix", "85001", "A#######"],
  ["AR", "Arkansas", "636021", "USA", "Little Rock", "72201", "#########"],
  ["CA", "California", "636014", "USA", "Sacramento", "95814", "A#######"],
  ["CO", "Colorado", "636020", "USA", "Denver", "80202", "#########"],
  ["CT", "Connecticut", "636006", "USA", "Hartford", "06103", "#########"],
  ["DE", "Delaware", "636011", "USA", "Wilmington", "19801", "#######"],
  ["DC", "District of Columbia", "636043", "USA", "Washington", "20001", "#########"],
  ["FL", "Florida", "636010", "USA", "Tallahassee", "32301", "A########"],
  ["GA", "Georgia", "636055", "USA", "Atlanta", "30301", "#########"],
  ["HI", "Hawaii", "636047", "USA", "Honolulu", "96801", "A########"],
  ["ID", "Idaho", "636050", "USA", "Boise", "83701", "X#######"],
  ["IL", "Illinois", "636035", "USA", "Springfield", "62701", "X#######"],
  ["IN", "Indiana", "636037", "USA", "Indianapolis", "46204", "X#######"],
  ["IA", "Iowa", "636018", "USA", "Des Moines", "50309", "#########"],
  ["KS", "Kansas", "636022", "USA", "Topeka", "66603", "X#######"],
  ["KY", "Kentucky", "636046", "USA", "Frankfort", "40601", "X#######"],
  ["LA", "Louisiana", "636007", "USA", "Baton Rouge", "70801", "#########"],
  ["ME", "Maine", "636041", "USA", "Augusta", "04330", "#######"],
  ["MD", "Maryland", "636003", "USA", "Annapolis", "21401", "X#######"],
  ["MA", "Massachusetts", "636002", "USA", "Boston", "02108", "X########"],
  ["MI", "Michigan", "636032", "USA", "Lansing", "48933", "A#######"],
  ["MN", "Minnesota", "636038", "USA", "Saint Paul", "55101", "A#######"],
  ["MS", "Mississippi", "636051", "USA", "Jackson", "39201", "#########"],
  ["MO", "Missouri", "636030", "USA", "Jefferson City", "65101", "X#######"],
  ["MT", "Montana", "636008", "USA", "Helena", "59601", "X#######"],
  ["NE", "Nebraska", "636054", "USA", "Lincoln", "68508", "A#######"],
  ["NV", "Nevada", "636049", "USA", "Carson City", "89701", "#########"],
  ["NH", "New Hampshire", "636039", "USA", "Concord", "03301", "#########"],
  ["NJ", "New Jersey", "636036", "USA", "Trenton", "08608", "A#######"],
  ["NM", "New Mexico", "636009", "USA", "Santa Fe", "87501", "#########"],
  ["NY", "New York", "636001", "USA", "Albany", "12207", "#########"],
  ["NC", "North Carolina", "636004", "USA", "Raleigh", "27601", "#########"],
  ["ND", "North Dakota", "636034", "USA", "Bismarck", "58501", "X#######"],
  ["OH", "Ohio", "636023", "USA", "Columbus", "43215", "X#######"],
  ["OK", "Oklahoma", "636058", "USA", "Oklahoma City", "73102", "X#######"],
  ["OR", "Oregon", "636029", "USA", "Salem", "97301", "#########"],
  ["PA", "Pennsylvania", "636025", "USA", "Harrisburg", "17101", "########"],
  ["RI", "Rhode Island", "636052", "USA", "Providence", "02903", "X#######"],
  ["SC", "South Carolina", "636005", "USA", "Columbia", "29201", "#########"],
  ["SD", "South Dakota", "636042", "USA", "Pierre", "57501", "#########"],
  ["TN", "Tennessee", "636053", "USA", "Nashville", "37201", "#########"],
  ["TX", "Texas", "636015", "USA", "Austin", "78701", "########"],
  ["UT", "Utah", "636040", "USA", "Salt Lake City", "84101", "#########"],
  ["VT", "Vermont", "636024", "USA", "Montpelier", "05602", "#########"],
  ["VA", "Virginia", "636000", "USA", "Richmond", "23219", "X#######"],
  ["WA", "Washington", "636045", "USA", "Olympia", "98501", "X#######"],
  ["WV", "West Virginia", "636061", "USA", "Charleston", "25301", "#########"],
  ["WI", "Wisconsin", "636031", "USA", "Madison", "53703", "A#######"],
  ["WY", "Wyoming", "636060", "USA", "Cheyenne", "82001", "#########"],
  ["AS", "American Samoa", "604427", "USA", "Pago Pago", "96799", "#######"],
  ["GU", "Guam", "636019", "USA", "Hagatna", "96910", "#######"],
  ["MP", "Northern Mariana Islands", "604430", "USA", "Saipan", "96950", "#######"],
  ["PR", "Puerto Rico", "604431", "USA", "San Juan", "00901", "#########"],
  ["VI", "U.S. Virgin Islands", "636062", "USA", "Charlotte Amalie", "00802", "#######"],
  ["AB", "Alberta", "604432", "CAN", "Edmonton", "T5J 0N3", "#########"],
  ["BC", "British Columbia", "636028", "CAN", "Victoria", "V8W 1A1", "########"],
  ["MB", "Manitoba", "636048", "CAN", "Winnipeg", "R3C 0V8", "########"],
  ["NB", "New Brunswick", "636017", "CAN", "Fredericton", "E3B 1B1", "#######"],
  ["NS", "Nova Scotia", "636013", "CAN", "Halifax", "B3H 2Y9", "########"],
  ["NT", "Northwest Territories", "604434", "CAN", "Yellowknife", "X1A 2P7", "########"],
  ["NU", "Nunavut", "604433", "CAN", "Iqaluit", "X0A 0H0", "#######"],
  ["ON", "Ontario", "636012", "CAN", "Toronto", "M5H 2N1", "A####-#####"],
  ["PE", "Prince Edward Island", "604426", "CAN", "Charlottetown", "C1A 1N3", "#######"],
  ["QC", "Quebec", "604428", "CAN", "Quebec City", "G1R 4S9", "A#########"],
  ["SK", "Saskatchewan", "636044", "CAN", "Regina", "S4P 3Y2", "#######"],
  ["YT", "Yukon", "604429", "CAN", "Whitehorse", "Y1A 1B4", "########"],
  ["CU", "Coahuila", "636056", "MEX", "Saltillo", "25000", "#########"],
  ["HL", "Hidalgo", "636057", "MEX", "Pachuca", "42000", "#########"],
];

export function findJurisdiction(code) {
  const wanted = String(code || "").trim().toUpperCase();
  const row = JURISDICTIONS.find((entry) => entry[0] === wanted);
  if (!row) return null;
  return {
    code: row[0],
    name: row[1],
    iin: row[2],
    country: row[3],
    city: row[4],
    postal: row[5],
    licensePattern: row[6]
  };
}

export const JURISDICTION_CODES = JURISDICTIONS.map((entry) => entry[0]);
