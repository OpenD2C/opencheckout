/**
 * Convert Excel pincode data to optimized JSON format
 * Run: node scripts/convert-pincode-data.js
 */

import XLSX from 'xlsx';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// State name to code mapping (based on Excel data format)
const stateNameToCode = {
  'ANDAMAN AND NICOBAR ISLANDS': 'AN',
  'ANDHRA PRADESH': 'AP',
  'ARUNACHAL PRADESH': 'AR',
  'ASSAM': 'AS',
  'BIHAR': 'BR',
  'CHANDIGARH': 'CH',
  'CHHATTISGARH': 'CG',
  'DADRA AND NAGAR HAVELI': 'DN',
  'DAMAN AND DIU': 'DD',
  'DELHI': 'DL',
  'GOA': 'GA',
  'GUJARAT': 'GJ',
  'HARYANA': 'HR',
  'HIMACHAL PRADESH': 'HP',
  'JAMMU AND KASHMIR': 'JK',
  'JHARKHAND': 'JH',
  'KARNATAKA': 'KA',
  'KERALA': 'KL',
  'LADAKH': 'LA',
  'LAKSHADWEEP': 'LD',
  'MADHYA PRADESH': 'MP',
  'MAHARASHTRA': 'MH',
  'MANIPUR': 'MN',
  'MEGHALAYA': 'ML',
  'MIZORAM': 'MZ',
  'NAGALAND': 'NL',
  'ODISHA': 'OR',
  'PUDUCHERRY': 'PY',
  'PUNJAB': 'PB',
  'RAJASTHAN': 'RJ',
  'SIKKIM': 'SK',
  'TAMIL NADU': 'TN',
  'TELANGANA': 'TS',
  'TRIPURA': 'TR',
  'UTTAR PRADESH': 'UP',
  'UTTARAKHAND': 'UK',
  'WEST BENGAL': 'WB',
};

// Read Excel file
const excelPath = path.join(__dirname, '../data/IN.xlsx');
const workbook = XLSX.readFile(excelPath);
const sheetName = workbook.SheetNames[0];
const worksheet = workbook.Sheets[sheetName];

// Convert to JSON
const data = XLSX.utils.sheet_to_json(worksheet);

console.log(`Processing ${data.length} pincode records...`);

// Create optimized lookup structure: { pincode: { city, state } }
const pincodeMap = {};
let processed = 0;
let skipped = 0;

// First, let's see what columns we have
if (data.length > 0) {
  console.log('Sample row keys:', Object.keys(data[0]));
}

data.forEach((row) => {
  // Use actual column names from Excel
  const pincode = String(row['Pincode'] || '').trim();
  const city = String(row['District'] || '').trim();
  const stateName = String(row['StateName'] || '').trim().toUpperCase();
  const officeName = String(row['OfficeName'] || '').trim();
  
  if (!pincode || pincode.length !== 6 || !/^\d{6}$/.test(pincode)) {
    skipped++;
    return;
  }
  
  // Map state name to code
  const stateCode = stateNameToCode[stateName] || null;
  
  if (!stateCode || !stateName) {
    // Skip entries without valid state, but don't log every one (too many)
    skipped++;
    return;
  }
  
  // Format city name (capitalize first letter of each word)
  const formattedCity = city
    .toLowerCase()
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
  
  // Format office name (capitalize first letter of each word)
  const formattedOfficeName = officeName
    .toLowerCase()
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
  
  // Store in map (if multiple entries for same pincode, keep the first one)
  if (!pincodeMap[pincode]) {
    pincodeMap[pincode] = {
      city: formattedCity,
      state: stateCode,
      officeName: formattedOfficeName || null
    };
    processed++;
  }
});

console.log(`Processed: ${processed} pincodes`);
console.log(`Skipped: ${skipped} records`);

// Save to JSON file
const outputPath = path.join(__dirname, '../data/pincodes.json');
fs.writeFileSync(outputPath, JSON.stringify(pincodeMap, null, 2));

console.log(`✅ Pincode data saved to: ${outputPath}`);
console.log(`📊 Total unique pincodes: ${Object.keys(pincodeMap).length}`);

