#!/usr/bin/env python3
import subprocess

# Check for SDK libraries
result = subprocess.run(['find', '/', '-name', 'libneurosdk*', '-o', '-name', 'neurosdk*'], 
                       capture_output=True, text=True)
print("SDK libraries:")
print(result.stdout[:2000])

# Check pip packages
result = subprocess.run(['pip3', 'list'], capture_output=True, text=True)
print("\nPython packages with 'neuro':")
for line in result.stdout.split('\n'):
    if 'neuro' in line.lower():
        print(line)
