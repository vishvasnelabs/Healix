export function activeJobs(queue) {
  const jobs = queue.jobs;
  return jobs.filter((job) => job.active).map((job) => job.id);
}
