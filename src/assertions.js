class AssertionManager {
  constructor(db) {
    this.db = db;
  }

  addAssertion(options) {
    const {
      pattern,
      status,
      'body-contains': bodyContains,
      'max-duration': maxDuration
    } = options;

    if (!pattern) {
      console.error('Pattern is required');
      return null;
    }

    const statusCode = status ? parseInt(status) : null;
    const maxDur = maxDuration ? parseInt(maxDuration) : null;

    const id = this.db.addAssertion(pattern, statusCode, bodyContains, maxDur);

    console.log('\n' + '='.repeat(80));
    console.log('  ASSERTION ADDED');
    console.log('='.repeat(80));
    console.log(`  ID:            ${id}`);
    console.log(`  Pattern:       ${pattern}`);
    if (statusCode) console.log(`  Status Code:   ${statusCode}`);
    if (bodyContains) console.log(`  Body Contains: ${bodyContains}`);
    if (maxDur) console.log(`  Max Duration:  ${maxDur}ms`);
    console.log('='.repeat(80) + '\n');

    return id;
  }

  listAssertions() {
    const assertions = this.db.getAssertions(false);

    console.log('\n' + '='.repeat(100));
    console.log('  ASSERTIONS');
    console.log('='.repeat(100));
    console.log(`  ${'ID'.padEnd(6)} ${'Enabled'.padEnd(8)} ${'Pattern'.padEnd(40)} ${'Conditions'.padEnd(40)}`);
    console.log('  ' + '─'.repeat(98));

    for (const a of assertions) {
      const conditions = [];
      if (a.status_code !== null) conditions.push(`status=${a.status_code}`);
      if (a.body_contains) conditions.push(`body~"${a.body_contains}"`);
      if (a.max_duration !== null) conditions.push(`duration<${a.max_duration}ms`);
      
      const conditionStr = conditions.join(', ') || 'none';
      console.log(`  ${String(a.id).padEnd(6)} ${(a.enabled ? '✓' : '✗').padEnd(8)} ${a.pattern.padEnd(40)} ${conditionStr.padEnd(40)}`);
    }

    console.log('='.repeat(100) + '\n');
    return assertions;
  }

  deleteAssertion(id) {
    const result = this.db.deleteAssertion(id);
    
    if (result.changes > 0) {
      console.log(`\n  ✓ Assertion ${id} deleted\n`);
    } else {
      console.log(`\n  ✗ Assertion ${id} not found\n`);
    }
    
    return result.changes > 0;
  }

  listViolations(limit = 50) {
    const violations = this.db.getViolations(limit);

    console.log('\n' + '='.repeat(120));
    console.log('  ASSERTION VIOLATIONS');
    console.log('='.repeat(120));
    console.log(`  ${'Time'.padEnd(20)} ${'Type'.padEnd(15)} ${'Expected'.padEnd(20)} ${'Actual'.padEnd(20)}  URL`);
    console.log('  ' + '─'.repeat(118));

    for (const v of violations) {
      const time = new Date(v.timestamp).toLocaleString();
      const url = v.url.length > 55 ? v.url.slice(0, 52) + '...' : v.url;
      const expected = String(v.expected || '').slice(0, 18);
      const actual = String(v.actual || '').slice(0, 18);
      
      console.log(`  ${time.padEnd(20)} ${v.type.padEnd(15)} ${expected.padEnd(20)} ${actual.padEnd(20)}  ${url}`);
    }

    console.log('='.repeat(120) + '\n');
    return violations;
  }
}

module.exports = AssertionManager;
