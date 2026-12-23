import xlsx from "xlsx";

const XLSX = (xlsx as unknown as { default?: typeof xlsx }).default ?? xlsx;

export default XLSX;
